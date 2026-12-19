import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { ToastHost } from "./components/ToastHost";
import { AuthProvider } from "./auth/AuthContext";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { AppLayout } from "./layouts/AppLayout";
import { ForbiddenPage } from "./pages/ForbiddenPage";
import { LoginPage } from "./pages/LoginPage";
import { MasterDataPage } from "./pages/MasterDataPage";
import { LoaAgreementsPage } from "./pages/LoaAgreementsPage";
import { LoaAuthoritiesPage } from "./pages/LoaAuthoritiesPage";
import { LoaDetailPage } from "./pages/LoaDetailPage";
import { LoaImportReviewPage } from "./pages/LoaImportReviewPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ProcurementRegisterPage } from "./pages/ProcurementRegisterPage";
import { ProformaInvoiceRegisterPage } from "./pages/ProformaInvoiceRegisterPage";
import { TaxInvoiceRegisterPage } from "./pages/TaxInvoiceRegisterPage";
import { ProcurementPage } from "./pages/ProcurementPage";
import { PurchaseOrdersPage } from "./pages/PurchaseOrdersPage";
import { PurchaseOrderDetailPage } from "./pages/PurchaseOrderDetailPage";
import { RequirementDetailPage } from "./pages/RequirementDetailPage";
import { ReceivingPage } from "./pages/ReceivingPage";
import { ReceiptDetailPage } from "./pages/ReceiptDetailPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ReportsPage } from "./pages/ReportsPage";
import { UsersPage } from "./pages/UsersPage";
import { AdministrationPage } from "./pages/AdministrationPage";
import { OrganizationSettingsPage } from "./pages/OrganizationSettingsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { TaxInvoicesPage } from "./pages/TaxInvoicesPage";
import { TaxInvoiceDetailPage } from "./pages/TaxInvoiceDetailPage";
import { ProformaInvoicesPage } from "./pages/ProformaInvoicesPage";
import { ProformaInvoiceDetailPage } from "./pages/ProformaInvoiceDetailPage";
import { DispatchPage } from "./pages/DispatchPage";
import { ChallanDetailPage } from "./pages/ChallanDetailPage";
import { QuotationsPage } from "./pages/QuotationsPage";
import { QuotationRegisterPage } from "./pages/QuotationRegisterPage";
import { QuotationDetailPage } from "./pages/QuotationDetailPage";
import { AlertsPage } from "./pages/AlertsPage";
import { PaymentsPage } from "./pages/PaymentsPage";
import { ReceivablesPage } from "./pages/ReceivablesPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastHost />
        <AppLayout>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forbidden" element={<ForbiddenPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/master-data" element={<MasterDataPage />} />
              <Route path="/master-data/loa-authorities" element={<LoaAuthoritiesPage />} />
              <Route path="/master-data/loa-agreements" element={<LoaAgreementsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/loas/:loaId" element={<LoaDetailPage />} />
              <Route path="/loa-imports/:importId" element={<LoaImportReviewPage />} />
              <Route path="/procurement" element={<ProcurementPage />} />
              <Route path="/procurement-register" element={<ProcurementRegisterPage />} />
              <Route path="/proforma-invoice-register" element={<ProformaInvoiceRegisterPage />} />
              <Route path="/tax-invoice-register" element={<TaxInvoiceRegisterPage />} />
              <Route path="/purchase-orders" element={<PurchaseOrdersPage />} />
              <Route path="/purchase-orders/:poId" element={<PurchaseOrderDetailPage />} />
              <Route path="/procurement-requirements/:requirementId" element={<RequirementDetailPage />} />
              <Route path="/receiving" element={<ReceivingPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/payments" element={<PaymentsPage />} />
              <Route path="/receivables" element={<ReceivablesPage />} />
              <Route path="/material-receipts/:receiptId" element={<ReceiptDetailPage />} />
              <Route path="/dispatch" element={<DispatchPage />} />
              <Route path="/supply-challans/:challanId" element={<ChallanDetailPage />} />
              <Route path="/proforma-invoices" element={<ProformaInvoicesPage />} />
              <Route path="/proforma-invoices/:piId" element={<ProformaInvoiceDetailPage />} />
              <Route path="/tax-invoices" element={<TaxInvoicesPage />} />
              <Route path="/tax-invoices/:invoiceId" element={<TaxInvoiceDetailPage />} />
              <Route path="/quotations" element={<QuotationsPage />} />
              <Route path="/quotation-register" element={<QuotationRegisterPage />} />
              <Route path="/quotations/:quotationId" element={<QuotationDetailPage />} />
              <Route path="/profile" element={<ProfilePage />} />
            </Route>
            <Route element={<ProtectedRoute requiredRole="SUPER-ADMIN" />}>
              <Route path="/users" element={<UsersPage />} />
              <Route path="/administration" element={<AdministrationPage />} />
              <Route path="/administration/organization-settings" element={<OrganizationSettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppLayout>
      </AuthProvider>
    </BrowserRouter>
  );
}
