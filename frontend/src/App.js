import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import "./App.css";
import BillingReports from "./components/BillingReports";
import LoginReports from "./components/loginReport/loginReport";
import ProtectedRoute from './components/loginReport/ProtectedRoute'; 
import ResetPassword from "./components/loginReport/ResetPassword";
import ReusableLhs from "./components/loginReport/reusableLhs";
import Dashboard from "./components/loginReport/dashboard";
import DealerReport from "./components/loginReport/DealerReport";
import CollectionReport from "./components/loginReport/Collection";
import ServiceRequestReport from "./components/loginReport/ServiceRequestReport";
import ManualJournalReport from "./components/loginReport/ManualJournalReport";
import AccountCreditTransfers from "./components/loginReport/AccountCreditTransfers";
import RbacRoles from "./components/loginReport/RbacRoles";
import BulkUploads from "./components/loginReport/BulkUploads";
import BulkDealerUploads from "./components/loginReport/BulkDealerUploads";
import MtvRegisteredCustomer from './components/loginReport/MtvRegisteredCustomer';
import ReferralCountReports from './components/loginReport/ReferralCountReports';
import SubscribedDealerReports from './components/loginReport/SubscribedDealerReports';
import SubscribedDisconnectedReports from './components/loginReport/SubscribedDisconnectedReport';
import DealerWisecollection from './components/loginReport/DealerWiseCollection';
import InvoiceReports from './components/loginReport/InvoiceReports';
import HdcReports from './components/loginReport/HdcReports';
import OrganizationDeviceReport from './components/loginReport/OrganizationDeviceReport';
import ActiveSubscriptionCustomerReport from './components/loginReport/ActiveSubscriptionCustomerReport';
import SubscriptionStateReport from './components/loginReport/SubscriptionStateReport';
import InactiveCustomerGroupsReport from './components/loginReport/InactiveCustomerGroupsReport';
import SixMonthSubscriptionReport from './components/loginReport/SixMonthSubscriptionReport';
import OttTagReport from './components/loginReport/OttTagReport';
import DhiraaguInvoiceReports from './components/loginReport/DhiraaguInvoiceReports';
import ActiveAccountsReport from './components/loginReport/ActiveAccountsReport';
import BulkAccountTermination from './components/loginReport/BulkAccountTermination';
import PackageRestore from './components/loginReport/PackageRestore';
import BulkService from './components/loginReport/BulkService';
import HDCCustomerReports from './components/loginReport/hdcCustomerReports';
import HdcCustomerInvocieReports from './components/loginReport/hdcCustomerInvoiceReports';
import HdcConsolidatedReports from './components/loginReport/hdcConsolidatedReports';
import OrderReports from './components/loginReport/OrderReports';
import OrderInvoicesReports from './components/loginReport/OrderInvoicesReports';
import VipCustomerReports from './components/loginReport/VipCustomerReports';
import DisconnectedReports from './components/loginReport/DisconnectedReports';
// import DealerInformation from './components/loginReport/DealerInformation';
// import CustomerPurchaseReports from './components/loginReport/CustomerPurchaseDates';
import RegistrationReports from './components/loginReport/RegistrationReports';
// import DeviceNames from './components/loginReport/DeviceNames';
// import DynamicReportBuilder from './components/loginReport/DynamicReportBuilder';
import CustomerReports from './components/loginReport/CustomerReports';
import { ToastContainer, Flip } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
// import RbacPermissions from "./components/loginReport/RbacPermissions";

function App() {
  return (
    <Router basename="/reports">
      <div className="App">
      <ToastContainer
          position="bottom-right"
          autoClose={5000}
          hideProgressBar={false}
          newestOnTop={false}
          closeOnClick
          rtl={false}
          pauseOnFocusLoss
          draggable
          pauseOnHover
          transition={Flip}
        />
        <Routes>
          <Route path="/login" element={<LoginReports />} />
          <Route path="/reset-password/:resetToken" element={<ResetPassword />} /> 

        {/* Protected routes */}
        <Route element={<ProtectedRoute />}>
        <Route path="/" element={<ReusableLhs />}>
        <Route path="subscription" element={<BillingReports />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="dealer" element={<DealerReport />} />
        <Route path="bulkUploads" element={<BulkUploads />} />
        <Route path="bulkDealerUploads" element={<BulkDealerUploads />} />
        <Route path="collection" element={<CollectionReport />} />
        <Route path="serviceRequest" element={<ServiceRequestReport />} />
        <Route path="manualJournal" element={<ManualJournalReport />} />
        <Route path="accountCreditTransfers" element={<AccountCreditTransfers />} />
        <Route path="mtv/registered" element={<MtvRegisteredCustomer />} />
        <Route path="rbac/roles" element={<RbacRoles />} />
        <Route path="mtv/registered/counts" element={<ReferralCountReports />} />
        <Route path="subscribed/dealers" element={<SubscribedDealerReports />} />
        <Route path="subscribed/disconnected" element={<SubscribedDisconnectedReports />} />
        <Route path="dealerWiseCollection" element={<DealerWisecollection />} />
        {/* <Route path="deviceNames" element={<DeviceNames />} /> */}
        {/* <Route path="dynamicReportBuilder" element={<DynamicReportBuilder />} /> */}
        <Route path="customerReports" element={<CustomerReports />} />
        <Route path="invoiceReports" element={<InvoiceReports />} />
        <Route path="hdcReports" element={<HdcReports/>} />
        <Route path="organizationDeviceReport" element={<OrganizationDeviceReport />} />
        <Route path="activeSubscriptionCustomers" element={<ActiveSubscriptionCustomerReport />} />
        <Route path="subscriptionState" element={<SubscriptionStateReport />} />
        <Route path="inactiveCustomerGroups" element={<InactiveCustomerGroupsReport />} />
        <Route path="sixMonthSubscriptionReport" element={<SixMonthSubscriptionReport />} />
        <Route path="ottTagReport" element={<OttTagReport />} />
        <Route path="dhiraaguInvoiceReports" element={<DhiraaguInvoiceReports />} />
        <Route path="activeAccounts" element={<ActiveAccountsReport />} />
        <Route path="bulkAccountTermination" element={<BulkAccountTermination />} />
        <Route path="packageRestore" element={<PackageRestore />} />
        <Route path="bulkService" element={<BulkService/>} />
        <Route path="hdcCustomer" element={<HDCCustomerReports/>} />
        <Route path="hdcCustomerInvoiceReports" element={<HdcCustomerInvocieReports/>} />
        <Route path="hdcConsolidatedReports" element={<HdcConsolidatedReports/>} />
        {/* <Route path="dealerInformation" element={<DealerInformation/>} /> */}
        {/* <Route path="customerPurchaseDates" element={<CustomerPurchaseReports/>} /> */}
        <Route path="registrationInformation" element={<RegistrationReports/>} />
        <Route path="orderReports" element={<OrderReports/>} />
        <Route path="orderInvoicesReports" element={<OrderInvoicesReports/>} />
        <Route path="vipCustomerReports" element={<VipCustomerReports/>} />
        <Route path="finance/disconnected-reports" element={<DisconnectedReports />} />
        {/* <Route path="rbac/permissions" element={<RbacPermissions />} /> */}
        </Route>
        </Route>
        </Routes>
      </div>
    </Router>
  );
}

export default App;
