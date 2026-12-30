"""Vendor payments against purchase orders, and the per-LOA purchase cost view.

Cost rule (owner decision): a purchase counts as an expense once its PO is issued; GST paid
to the vendor is reclaimable, so cost is the taxable amount and GST is shown separately.
"""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select

from app.core.errors import AppError
from app.models.auth import AuditLog
from app.models.invoicing import TaxInvoice
from app.models.master_data import Loa, Project
from app.models.procurement import PurchaseOrder
from app.models.vendor_payments import VendorPayment

PAYABLE_STATUSES = ("ISSUED", "PARTIALLY_FULFILLED", "FULFILLED", "CLOSED")
ZERO = Decimal("0.00")


class VendorPaymentService:
    def __init__(self, session) -> None:
        self.session = session

    async def _po(self, po_id: UUID) -> PurchaseOrder:
        po = await self.session.get(PurchaseOrder, po_id)
        if po is None:
            raise AppError(404, "purchase_order_not_found", "Purchase order does not exist.")
        return po

    async def _paid(self, po_id: UUID) -> Decimal:
        return await self.session.scalar(
            select(func.coalesce(func.sum(VendorPayment.amount), 0)).where(
                VendorPayment.purchase_order_id == po_id, VendorPayment.status == "ACTIVE"
            )
        )

    def _audit(self, actor_id, action, entity_id, old, new, reason=None) -> None:
        self.session.add(
            AuditLog(
                actor_user_id=actor_id,
                action=action,
                entity_type="vendor_payment",
                entity_id=str(entity_id),
                old_value=old,
                new_value=new,
                reason=reason,
            )
        )

    async def list_for_po(self, po_id: UUID) -> dict:
        po = await self._po(po_id)
        rows = (
            await self.session.scalars(
                select(VendorPayment)
                .where(VendorPayment.purchase_order_id == po_id)
                .order_by(VendorPayment.paid_on, VendorPayment.created_at)
            )
        ).all()
        paid = sum((r.amount for r in rows if r.status == "ACTIVE"), ZERO)
        return {
            "po_total": po.grand_total,
            "paid": paid,
            "payable": po.grand_total - paid,
            "payments": rows,
        }

    async def record(self, po_id: UUID, data: dict, actor_id: UUID) -> VendorPayment:
        po = await self._po(po_id)
        await self.session.refresh(po, with_for_update=True)
        if po.status not in PAYABLE_STATUSES:
            raise AppError(
                409,
                "po_not_payable",
                "Payments can be recorded only against an issued purchase order.",
            )
        remaining = po.grand_total - await self._paid(po_id)
        if data["amount"] > remaining:
            raise AppError(
                409,
                "payment_exceeds_payable",
                f"Only {remaining:,.2f} is still payable on this purchase order.",
            )
        row = VendorPayment(purchase_order_id=po_id, created_by_user_id=actor_id, **data)
        self.session.add(row)
        await self.session.flush()
        self._audit(
            actor_id,
            "record_payment",
            row.id,
            None,
            {
                "po_number": po.po_number,
                "amount": str(row.amount),
                "paid_on": str(row.paid_on),
                "mode": row.payment_mode,
            },
        )
        await self.session.commit()
        return row

    async def void(self, po_id: UUID, payment_id: UUID, reason: str, actor_id: UUID):
        row = await self.session.get(VendorPayment, payment_id)
        if row is None or row.purchase_order_id != po_id:
            raise AppError(404, "payment_not_found", "Payment does not exist.")
        if row.status == "VOID":
            raise AppError(409, "payment_already_void", "This payment is already void.")
        row.status = "VOID"
        row.void_reason = reason
        row.voided_at = datetime.now(UTC)
        row.voided_by_user_id = actor_id
        self._audit(
            actor_id,
            "void_payment",
            row.id,
            {"status": "ACTIVE", "amount": str(row.amount)},
            {"status": "VOID"},
            reason,
        )
        await self.session.commit()
        return row

    async def has_payments(self, po_id: UUID) -> bool:
        return await self._paid(po_id) > 0

    async def project_costs(self) -> list[dict]:
        pos = (
            await self.session.scalars(
                select(PurchaseOrder)
                .where(PurchaseOrder.status.in_(PAYABLE_STATUSES))
                .order_by(PurchaseOrder.po_date, PurchaseOrder.po_number)
            )
        ).all()
        paid_rows = await self.session.execute(
            select(VendorPayment.purchase_order_id, func.sum(VendorPayment.amount))
            .where(VendorPayment.status == "ACTIVE")
            .group_by(VendorPayment.purchase_order_id)
        )
        paid = dict(paid_rows.all())
        billed_rows = await self.session.execute(
            select(TaxInvoice.project_id, TaxInvoice.loa_id, func.sum(TaxInvoice.taxable_amount))
            .where(TaxInvoice.status == "ISSUED")
            .group_by(TaxInvoice.project_id, TaxInvoice.loa_id)
        )
        groups: dict[tuple, dict] = {}
        for project_id, loa_id, amount in billed_rows.all():
            groups[(project_id, loa_id)] = {"billed": amount, "pos": []}
        for po in pos:
            group = groups.setdefault((po.project_id, po.loa_id), {"billed": ZERO, "pos": []})
            gst = po.cgst_amount + po.sgst_amount + po.igst_amount
            group["pos"].append(
                {
                    "po_id": po.id,
                    "po_number": po.po_number,
                    "po_date": po.po_date,
                    "status": po.status,
                    "vendor": (po.vendor_snapshot or {}).get("legal_name", ""),
                    "taxable": po.taxable_amount,
                    "gst": gst,
                    "total": po.grand_total,
                    "paid": paid.get(po.id, ZERO),
                    "payable": po.grand_total - paid.get(po.id, ZERO),
                }
            )
        projects = {p.id: p for p in await self.session.scalars(select(Project))}
        loas = {x.id: x for x in await self.session.scalars(select(Loa))}
        result = []
        for (project_id, loa_id), group in groups.items():
            if not group["pos"]:
                continue  # only LOAs that actually have purchases belong in the cost view
            taxable = sum((p["taxable"] for p in group["pos"]), ZERO)
            result.append(
                {
                    "project_id": project_id,
                    "project": projects[project_id].name if project_id in projects else "",
                    "loa_id": loa_id,
                    "loa_number": loas[loa_id].loa_number if loa_id in loas else None,
                    "purchase_taxable": taxable,
                    "purchase_gst": sum((p["gst"] for p in group["pos"]), ZERO),
                    "purchase_total": sum((p["total"] for p in group["pos"]), ZERO),
                    "paid": sum((p["paid"] for p in group["pos"]), ZERO),
                    "payable": sum((p["payable"] for p in group["pos"]), ZERO),
                    "billed_taxable": group["billed"],
                    "margin": group["billed"] - taxable,
                    "purchase_orders": group["pos"],
                }
            )
        return sorted(result, key=lambda r: (r["project"], r["loa_number"] or ""))
