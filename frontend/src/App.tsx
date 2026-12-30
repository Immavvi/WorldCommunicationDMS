import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { ToastHost } from "./components/ToastHost";
import { AuthProvider } from "./auth/AuthContext";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { AppLayout } from "./layouts/AppLayout";
import { ForbiddenPage } from "./pages/ForbiddenPage";
import { LoginPage } from "./pages/LoginPage";
import { ProductCataloguePage } from "./pages/ProductCataloguePage";
import { MasterDataPage } from "./pages/MasterDataPage";
import { LoaAgreementsPage } from "./pages/LoaAgreementsPage";
import { LoaAuthoritiesPage } from "./pages/LoaAuthoritiesPage";
import { LoaDetailPage } from "./pages/LoaDetailPage";
import { LoaImportReviewPage } from "./pages/LoaImportReviewPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { SupplyChallanRegisterPage } from "./pages/SupplyChallanRegisterPage";
import { TaxInvoiceRegisterPage } from "./pages/TaxInvoiceRegisterPage";
import { CreatePurchaseOrderPage } from "./pages/CreatePurchaseOrderPage";
import { DeletedItemsPage } from "./pages/DeletedItemsPage";
import { PurchaseOrdersPage } from "./pages/PurchaseOrdersPage";
import { PurchaseOrderDetailPage } from "./pages/PurchaseOrderDetailPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ReportsPage } from "./pages/ReportsPage";
import { UsersPage } from "./pages/UsersPage";
import { AdministrationPage } from "./pages/AdministrationPage";
import { OrganizationSettingsPage } from "./pages/OrganizationSettingsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { TaxInvoicesPage } from "./pages/TaxInvoicesPage";
import { TaxInvoiceDetailPage } from "./pages/TaxInvoiceDetailPage";
import { DispatchPage } from "./pages/DispatchPage";
import { ChallanDetailPage } from "./pages/ChallanDetailPage";
import { QuotationsPage } from "./pages/QuotationsPage";
import { QuotationRegisterPage } from "./pages/QuotationRegisterPage";
import { QuotationDetailPage } from "./pages/QuotationDetailPage";
import { AlertsPage } from "./pages/AlertsPage";
import { ProjectCostsPage } from "./pages/ProjectCostsPage";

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
              <Route path="/master-data/product-catalogue" element={<ProductCataloguePage />} />
              <Route path="/product-catalogue" element={<Navigate to="/master-data/product-catalogue" replace />} />
              <Route path="/master-data" element={<MasterDataPage />} />
              <Route path="/master-data/loa-authorities" element={<LoaAuthoritiesPage />} />
              <Route path="/master-data/loa-agreements" element={<LoaAgreementsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/loas/:loaId" element={<LoaDetailPage />} />
              <Route path="/loa-imports/:importId" element={<LoaImportReviewPage />} />
              <Route path="/supply-challan-register" element={<SupplyChallanRegisterPage />} />
              <Route path="/tax-invoice-register" element={<TaxInvoiceRegisterPage />} />
              <Route path="/purchase-orders" element={<PurchaseOrdersPage />} />
              <Route path="/deleted" element={<DeletedItemsPage />} />
              <Route path="/purchase-orders/new" element={<CreatePurchaseOrderPage />} />
              <Route path="/purchase-orders/:poId" element={<PurchaseOrderDetailPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/project-costs" element={<ProjectCostsPage />} />
              <Route path="/dispatch" element={<DispatchPage />} />
              <Route path="/supply-challans/:challanId" element={<ChallanDetailPage />} />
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
