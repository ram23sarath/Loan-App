import React, { useState, useRef, useMemo, useEffect } from "react";
import ReactDOM from "react-dom";
import { motion, Variants, AnimatePresence } from "framer-motion";
import type {
  Customer,
  LoanWithCustomer,
  SubscriptionWithCustomer,
  Installment,
  DataEntry,
} from "../../types";
import GlassCard from "../ui/GlassCard";
import RecordLoanModal from "./RecordLoanModal";
import RecordSubscriptionModal from "./RecordSubscriptionModal";
import RecordDataEntryModal from "./RecordDataEntryModal";
import CustomerDetailHeader from "./customer-detail/components/CustomerDetailHeader";
import CustomerDetailMobileActions from "./customer-detail/components/CustomerDetailMobileActions";
import CustomerDetailBanners from "./customer-detail/components/CustomerDetailBanners";
import useFocusTrap from "../hooks/useFocusTrap";
import {
  LandmarkIcon,
  HistoryIcon,
  Trash2Icon,
} from "../../constants";
import { formatDate } from "../../utils/dateFormatter";
import DeleteConfirmationModal from "./DeleteConfirmationModal";
import {
  buildInstallmentsByLoanId,
  calculateLoanMetrics,
  calculateOngoingLoanInfo,
  calculateSummaryTotals,
  formatCurrency,
  isLoanOngoing,
} from "./customer-detail/utils/calculations";
import { useSubscriptionSort } from "./customer-detail/hooks/useSubscriptionSort";
import { useCustomerInterest } from "./customer-detail/hooks/useCustomerInterest";
import { useModalBodyEffects } from "./customer-detail/hooks/useModalBodyEffects";
import { useCustomerDetailActions } from "./customer-detail/hooks/useCustomerDetailActions";
import { useData } from "../../context/DataContext";
import { buildAvatarPublicUrl } from "../../lib/avatarStorage";
import { getAvatarMetadata } from "../../utils/avatarUtils";
import { fetchCustomerAvatarMetadata } from "../../lib/customerAvatarApi";

interface CustomerDetailModalProps {
  customer: Customer;
  loans: LoanWithCustomer[];
  subscriptions: SubscriptionWithCustomer[];
  installments: Installment[];
  dataEntries?: DataEntry[];
  onClose: () => void;
  deleteLoan: (loanId: string) => Promise<void>;
  deleteSubscription: (subscriptionId: string) => Promise<void>;
  deleteInstallment: (installmentId: string) => Promise<void>;
  deleteDataEntry?: (dataEntryId: string) => Promise<void>;
  onEditLoan?: (loan: LoanWithCustomer) => void;
  onEditSubscription?: (sub: SubscriptionWithCustomer) => void;
  onEditInstallment?: (installment: Installment) => void;
  onEditDataEntry?: (dataEntry: DataEntry) => void;
}

type CustomerDetailSection = "loans" | "subscriptions" | "entries" | null;

const sortEntriesLatestFirst = (entries: DataEntry[]) =>
  [...entries].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

const backdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.2, ease: "easeOut" } },
  exit: { opacity: 0, transition: { duration: 0.2, ease: "easeIn" } },
};

const modalVariants: Variants = {
  hidden: { opacity: 0, y: 24, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      type: "spring",
      stiffness: 320,
      damping: 28,
      mass: 0.8,
    },
  },
  exit: {
    opacity: 0,
    y: 16,
    scale: 0.97,
    transition: { duration: 0.18, ease: "easeIn" },
  },
};

// Helper function to stop event propagation with proper TypeScript typing
// React.SyntheticEvent covers all event types (pointer, mouse, touch, etc.)
const stopAllPropagation = (e: React.SyntheticEvent<unknown>): void => {
  e.stopPropagation();
};

// Define variants for the note's expansion with concrete values for smooth animation
// Using maxHeight allows interpolation between two concrete pixel values
const noteVariants: Variants = {
  collapsed: {
    maxHeight: "2.5rem", // ~2 lines of text (line-height ~1.25rem)
    opacity: 1,
    overflow: "hidden",
    transition: {
      maxHeight: { duration: 0.3, ease: "easeInOut" },
      opacity: { duration: 0.2, ease: "easeOut" },
    },
  },
  expanded: {
    maxHeight: "500px", // Large enough to accommodate most notes
    opacity: 1,
    overflow: "visible",
    transition: {
      maxHeight: { duration: 0.3, ease: "easeInOut" },
      opacity: { duration: 0.2, ease: "easeIn" },
    },
  },
};

const installmentRowVariants: Variants = {
  hidden: {
    opacity: 0,
    height: 0,
    transition: {
      duration: 0.2,
      ease: "easeOut",
    },
  },
  visible: {
    opacity: 1,
    height: "auto",
    transition: {
      duration: 0.3,
      ease: "easeIn",
    },
  },
};

const installmentCardVariants: Variants = {
  hidden: {
    opacity: 0,
    height: 0,
    marginTop: 0,
    transition: {
      duration: 0.2,
      ease: "easeOut",
    },
  },
  visible: {
    opacity: 1,
    height: "auto",
    marginTop: "0.75rem",
    transition: {
      duration: 0.3,
      ease: "easeIn",
    },
  },
};

const buttonVariants: Variants = {
  idle: { scale: 1 },
  hover: {
    scale: 1.05,
    transition: {
      type: "spring",
      stiffness: 400,
      damping: 20,
    },
  },
  tap: {
    scale: 0.95,
    transition: {
      type: "spring",
      stiffness: 400,
      damping: 20,
    },
  },
};

const panelRevealVariants: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.4,
      ease: "easeOut",
      staggerChildren: 0.08,
    },
  },
};

const panelChildVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: "easeOut" },
  },
};

const CustomerDetailModal: React.FC<CustomerDetailModalProps> = ({
  customer,
  loans,
  subscriptions,
  installments,
  dataEntries = [],
  onClose,
  deleteLoan,
  deleteSubscription,
  deleteInstallment,
  deleteDataEntry,
  onEditLoan,
  onEditSubscription,
  onEditInstallment,
  onEditDataEntry,
}) => {
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [expandedLoanId, setExpandedLoanId] = useState<string | null>(null);
  const [mobileActiveSection, setMobileActiveSection] =
    useState<CustomerDetailSection>(null);
  const [profileCollapsed, setProfileCollapsed] = useState(false);
  const [profileHovered, setProfileHovered] = useState(false);
  const [customerAvatarPath, setCustomerAvatarPath] = useState<string | null>(null);
  const [customerAvatarUpdatedAt, setCustomerAvatarUpdatedAt] =
    useState<string | null>(null);
  const noteRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const mainScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileSectionsScrollRef = useRef<HTMLDivElement | null>(null);
  const loansSectionRef = useRef<HTMLDivElement | null>(null);
  const subscriptionsSectionRef = useRef<HTMLDivElement | null>(null);
  const entriesSectionRef = useRef<HTMLDivElement | null>(null);
  const { session } = useData();

  const interestCharged = useCustomerInterest(customer.id);

  const installmentsByLoanId = useMemo(() => {
    return buildInstallmentsByLoanId(installments);
  }, [installments]);

  const summaryTotals = useMemo(() => {
    return calculateSummaryTotals(
      loans,
      subscriptions,
      installments,
      dataEntries,
      interestCharged,
    );
  }, [loans, subscriptions, dataEntries, interestCharged, installments]);
  const sortedDataEntries = useMemo(
    () => sortEntriesLatestFirst(dataEntries),
    [dataEntries],
  );

  const {
    subscriptionSortBy,
    subscriptionSortOrder,
    sortedSubscriptions,
    toggleDateSort,
    toggleAmountSort,
    toggleReceiptSort,
  } = useSubscriptionSort(subscriptions);

  const {
    deleteLoanTarget,
    setDeleteLoanTarget,
    deleteSubTarget,
    setDeleteSubTarget,
    deleteInstTarget,
    setDeleteInstTarget,
    deleteDataEntryTarget,
    setDeleteDataEntryTarget,
    showRecordLoan,
    setShowRecordLoan,
    showRecordSubscription,
    setShowRecordSubscription,
    showRecordDataEntry,
    setShowRecordDataEntry,
    editingDataEntry,
    setEditingDataEntry,
    isDeletingDataEntry,
    isDeletingLoan,
    isDeletingSubscription,
    isDeletingInstallment,
    deleteError,
    setDeleteError,
    isExporting,
    exportError,
    setExportError,
    exportSuccess,
    setExportSuccess,
    anyInternalModalOpen,
    closeTopInternalModal,
    confirmDeleteLoan,
    confirmDeleteSubscription,
    confirmDeleteInstallment,
    confirmDeleteDataEntry,
    handleIndividualExport,
  } = useCustomerDetailActions({
    customer,
    loans,
    subscriptions,
    installments,
    deleteLoan,
    deleteSubscription,
    deleteInstallment,
    deleteDataEntry,
    installmentsByLoanId,
  });

  const deleteLoanRef = useRef<HTMLDivElement | null>(null);
  const deleteSubRef = useRef<HTMLDivElement | null>(null);
  const deleteInstRef = useRef<HTMLDivElement | null>(null);
  const deleteDataEntryRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(deleteLoanRef, "button");
  useFocusTrap(deleteSubRef, "button");
  useFocusTrap(deleteInstRef, "button");
  useFocusTrap(deleteDataEntryRef, "button");

  useModalBodyEffects({
    expandedNoteId,
    noteRefs,
    anyInternalModalOpen,
    closeTopInternalModal,
    onClose,
    onCollapseNote: () => setExpandedNoteId(null),
  });

  const handleNoteClick = (id: string) => {
    setExpandedNoteId(expandedNoteId === id ? null : id);
  };

  const ongoingLoanInfo = useMemo(() => {
    return calculateOngoingLoanInfo(loans, installmentsByLoanId);
  }, [loans, installmentsByLoanId]);

  const hasOngoingLoan = !!ongoingLoanInfo;

  useEffect(() => {
    let cancelled = false;

    const loadCustomerAvatar = async () => {
      const customerUserId = String(customer.user_id || "").trim();
      if (!customerUserId) {
        if (!cancelled) {
          setCustomerAvatarPath(null);
          setCustomerAvatarUpdatedAt(null);
        }
        return;
      }

      const currentUserMetadata = getAvatarMetadata(
        (session?.user?.user_metadata as Record<string, unknown> | undefined) ||
          null,
      );
      const isSelf = session?.user?.id === customerUserId;

      if (isSelf && currentUserMetadata.avatarPath) {
        if (!cancelled) {
          setCustomerAvatarPath(currentUserMetadata.avatarPath);
          setCustomerAvatarUpdatedAt(currentUserMetadata.avatarUpdatedAt);
        }
        return;
      }

      const metadata = await fetchCustomerAvatarMetadata(
        customerUserId,
        session?.access_token,
      );

      if (cancelled) return;

      setCustomerAvatarPath(metadata.avatarPath);
      setCustomerAvatarUpdatedAt(metadata.avatarUpdatedAt);
    };

    void loadCustomerAvatar();

    return () => {
      cancelled = true;
    };
  }, [
    customer.user_id,
    session?.access_token,
    session?.user?.id,
    session?.user?.user_metadata,
  ]);

  const customerAvatarUrl = useMemo(() => {
    return buildAvatarPublicUrl(customerAvatarPath, customerAvatarUpdatedAt);
  }, [customerAvatarPath, customerAvatarUpdatedAt]);

  useEffect(() => {
    if (
      profileCollapsed ||
      profileHovered ||
      typeof window === "undefined" ||
      !window.matchMedia("(min-width: 1024px)").matches
    ) {
      return;
    }

    const timer = window.setTimeout(() => setProfileCollapsed(true), 2800);
    return () => window.clearTimeout(timer);
  }, [customer.id, profileCollapsed, profileHovered]);

  const navigateToSection = (section: CustomerDetailSection) => {
    setMobileActiveSection((currentSection) =>
      currentSection === section ? null : section,
    );
  };

  // Scroll to section after React commits the state and DOM update
  useEffect(() => {
    if (mobileActiveSection === null) {
      mainScrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      mobileSectionsScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    let refToScroll: HTMLDivElement | null = null;

    if (mobileActiveSection === "loans") {
      refToScroll = loansSectionRef.current;
    } else if (mobileActiveSection === "subscriptions") {
      refToScroll = subscriptionsSectionRef.current;
    } else if (mobileActiveSection === "entries") {
      refToScroll = entriesSectionRef.current;
    }

    if (refToScroll) {
      refToScroll.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [mobileActiveSection]);

  return ReactDOM.createPortal(
    <motion.div
      className="fixed inset-0 z-50 flex items-start md:items-center justify-center bg-black/40 p-4"
      style={{
        paddingTop: "max(1rem, env(safe-area-inset-top))",
        paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
      }}
      variants={backdropVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      onClick={onClose}
    >
      <motion.div
        className="relative w-full max-w-7xl h-[95vh] flex flex-col overflow-hidden"
        variants={modalVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
        onClick={(e) => e.stopPropagation()}
      >
        <motion.div
          className="pointer-events-none absolute -top-24 -left-24 w-64 h-64 rounded-full bg-indigo-400/20 blur-3xl"
          animate={{ x: [0, 20, 0], y: [0, -10, 0], opacity: [0.35, 0.55, 0.35] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.div
          className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-cyan-400/20 blur-3xl"
          animate={{ x: [0, -18, 0], y: [0, 12, 0], opacity: [0.3, 0.5, 0.3] }}
          transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
        />

        <div
          ref={mainScrollContainerRef}
          className="relative z-10 mt-2 sm:mt-4 flex-1 min-h-0 px-2 pb-28 sm:px-0 md:pb-4 overflow-y-auto lg:overflow-hidden"
        >
          <div className="min-h-0 lg:h-full flex flex-col lg:flex-row gap-3 sm:gap-4 lg:gap-3 lg:overflow-hidden">
            <aside
              onMouseEnter={() => {
                setProfileHovered(true);
                if (profileCollapsed) setProfileCollapsed(false);
              }}
              onMouseLeave={() => setProfileHovered(false)}
              className={`w-full lg:shrink-0 lg:min-h-0 lg:h-full transition-[width] duration-500 ease-out ${profileCollapsed ? "lg:w-24" : "lg:w-[22rem]"}`}
            >
              <motion.div
                className="lg:h-full lg:overflow-y-auto lg:pr-1 scrollbar-thin scrollbar-thumb-gray-400 scrollbar-track-gray-200 dark:scrollbar-thumb-slate-600 dark:scrollbar-track-slate-800"
                variants={panelRevealVariants}
                initial="hidden"
                animate="visible"
              >
                <div className={profileCollapsed ? "lg:hidden" : ""}>
                  <motion.div variants={panelChildVariants}>
                    <CustomerDetailHeader
                      customer={customer}
                      summaryTotals={summaryTotals}
                      interestCharged={interestCharged}
                      isExporting={isExporting}
                      onExport={handleIndividualExport}
                      avatarImageUrl={customerAvatarUrl}
                      onClose={onClose}
                      panelMode
                    />
                  </motion.div>
                </div>
                <div className={`${profileCollapsed ? "hidden lg:flex" : "hidden"} h-full min-h-0 flex-col items-center gap-3 overflow-y-auto rounded-2xl border border-gray-200 bg-white/90 px-2 py-3 shadow-sm dark:border-dark-border dark:bg-dark-card`}>
                  <button
                    type="button"
                    onClick={() => setProfileCollapsed(false)}
                    aria-label={`Expand ${customer.name} profile`}
                    title={`${customer.name} · Expand profile`}
                    className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 text-sm font-bold text-white ring-2 ring-indigo-200 transition hover:ring-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    {customerAvatarUrl ? (
                      <img src={customerAvatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (customer.name || "CU").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase()
                    )}
                  </button>
                  <span className="line-clamp-3 w-full whitespace-normal break-words [overflow-wrap:anywhere] text-center text-[11px] font-semibold leading-tight text-slate-700 dark:text-slate-200" title={customer.name}>
                    {customer.name}
                  </span>
                  <div className="w-full space-y-2 border-t border-gray-200 pt-3 dark:border-dark-border">
                    {[
                      { label: "Loan", value: summaryTotals.totalLoan, color: "text-emerald-600 dark:text-emerald-400" },
                      { label: "Subscription", value: summaryTotals.totalSubscription, color: "text-cyan-600 dark:text-cyan-400" },
                      { label: "Net", value: summaryTotals.netTotal, color: "text-indigo-600 dark:text-indigo-400" },
                    ].map((item) => (
                      <div key={item.label} className="rounded-lg bg-slate-100/80 px-1.5 py-2 text-center dark:bg-slate-800/80" title={`${item.label}: ${formatCurrency(item.value)}`}>
                        <span className="block text-[9px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{item.label}</span>
                        <span className={`mt-0.5 block break-words text-[10px] font-bold leading-tight ${item.color}`}>{formatCurrency(item.value)}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close customer details"
                    className="mt-auto flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-700 dark:hover:text-white"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
              </motion.div>
            </aside>

            <motion.section
              ref={mobileSectionsScrollRef}
              className="flex-1 min-h-0 h-full pb-2 overflow-y-auto overflow-x-hidden scrollbar-thin scrollbar-thumb-gray-400 scrollbar-track-gray-200 dark:scrollbar-thumb-slate-600 dark:scrollbar-track-slate-800"
              variants={panelRevealVariants}
              initial="hidden"
              animate="visible"
            >
              <div className="lg:hidden sticky top-0 z-20 mb-3 pb-2 bg-white/95 dark:bg-dark-bg/95 backdrop-blur supports-[backdrop-filter]:bg-white/75 dark:supports-[backdrop-filter]:bg-dark-bg/70 border-b border-gray-200 dark:border-dark-border">
                <div className="grid grid-cols-3 gap-2 pt-2">
                  <button
                    onClick={() => navigateToSection("loans")}
                    aria-pressed={mobileActiveSection === "loans"}
                    className={`px-2 py-2 rounded-lg text-xs font-semibold transition-colors ${mobileActiveSection === "loans" ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/20 dark:text-indigo-300"}`}
                  >
                    Loans
                  </button>
                  <button
                    onClick={() => navigateToSection("subscriptions")}
                    aria-pressed={mobileActiveSection === "subscriptions"}
                    className={`px-2 py-2 rounded-lg text-xs font-semibold transition-colors ${mobileActiveSection === "subscriptions" ? "bg-cyan-600 text-white" : "bg-cyan-50 text-cyan-700 dark:bg-cyan-900/20 dark:text-cyan-300"}`}
                  >
                    Subscriptions
                  </button>
                  <button
                    onClick={() => navigateToSection("entries")}
                    aria-pressed={mobileActiveSection === "entries"}
                    className={`px-2 py-2 rounded-lg text-xs font-semibold transition-colors ${mobileActiveSection === "entries" ? "bg-pink-600 text-white" : "bg-pink-50 text-pink-700 dark:bg-pink-900/20 dark:text-pink-300"}`}
                  >
                    Expenditures
                  </button>
                </div>
              </div>

              <motion.div
                ref={loansSectionRef}
                id="customer-section-loans"
                className={`${mobileActiveSection === null || mobileActiveSection === "loans" ? "block" : "hidden"} lg:block mb-3 sm:mb-6 scroll-mt-24`}
                variants={panelChildVariants}
              >
                {/* Loans Section */}
          <GlassCard
            className="w-full !p-3 sm:!p-6 dark:bg-dark-card dark:border-dark-border transition-all duration-300 hover:shadow-[0_18px_45px_-28px_rgba(79,70,229,0.55)]"
            disable3D
          >
            <h3 className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 mb-3 sm:mb-4 text-base sm:text-2xl font-semibold dark:text-dark-text">
              <div className="flex items-center gap-2 sm:gap-3">
                <LandmarkIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                <span>Loans</span>
              </div>
              {loans.length > 0 && (
                <span className="text-xs sm:text-lg font-normal text-green-600 dark:text-green-400 sm:ml-auto order-3 sm:order-none">
                  (Total:{" "}
                  {formatCurrency(
                    loans.reduce(
                      (acc, loan) =>
                        acc + loan.original_amount + loan.interest_amount,
                      0,
                    ),
                  )}
                  )
                </span>
              )}
              <div className="ml-auto sm:ml-0">
                <motion.button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRecordLoan(true);
                  }}
                  className="hidden md:inline-flex px-3 py-2 sm:py-1 rounded-lg text-white text-xs sm:text-sm bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 shadow-[0_10px_24px_-14px_rgba(79,70,229,0.85)] font-semibold"
                  variants={buttonVariants}
                  initial="idle"
                  whileHover="hover"
                  whileTap="tap"
                >
                  Record Loan
                </motion.button>
              </div>
            </h3>
            {loans.length > 0 ? (
              <div className="overflow-x-auto">
                {/* Desktop Table */}
                <table className="min-w-full border-collapse hidden md:table">
                  <thead>
                    <tr className="bg-gray-100/70 dark:bg-slate-700">
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        #
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Loan Amount
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Interest
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Total Repayable
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Paid
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Balance
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Check #
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Installments
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Date
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Status
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loans.map((loan, idx) => {
                      const loanInstallments =
                        installmentsByLoanId.get(loan.id) || [];
                      const { amountPaid, totalRepayable, balance, isPaidOff } =
                        calculateLoanMetrics(loan, installmentsByLoanId);
                      const isExpanded = expandedLoanId === loan.id;
                      const loanInstallmentsId = `loan-installments-${loan.id}`;

                      return (
                        <React.Fragment key={loan.id}>
                          <tr className="even:bg-gray-50/50 hover:bg-indigo-50/50 transition-colors dark:even:bg-slate-700/50 dark:hover:bg-indigo-900/30">
                            <td className="px-4 py-2 border-b dark:border-dark-border font-medium text-sm text-gray-700 dark:text-dark-text">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedLoanId(isExpanded ? null : loan.id)
                                }
                                aria-expanded={isExpanded}
                                aria-controls={loanInstallmentsId}
                                aria-label={`${isExpanded ? "Collapse" : "Expand"} installments for loan #${idx + 1}`}
                                className="inline-flex min-h-10 min-w-10 items-center gap-1 rounded-md px-2 py-1 hover:text-indigo-600 dark:hover:text-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70"
                              >
                                <span>{isExpanded ? "▼" : "▶"}</span>
                                <span>{idx + 1}</span>
                              </button>
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                              {formatCurrency(loan.original_amount)}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                              {formatCurrency(loan.interest_amount)}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border font-semibold dark:text-dark-text">
                              {formatCurrency(totalRepayable)}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border text-green-600 dark:text-green-400">
                              {formatCurrency(amountPaid)}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border text-red-600 dark:text-red-400">
                              {formatCurrency(balance)}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                              {loan.check_number || "-"}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                              {loanInstallments.length}/{loan.total_instalments}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                              {formatDate(loan.payment_date)}
                            </td>
                            <td
                              className={`px-4 py-2 border-b dark:border-dark-border font-semibold ${isPaidOff ? "text-green-600 dark:text-green-400" : "text-orange-600 dark:text-orange-400"}`}
                            >
                              {isPaidOff ? "Paid Off" : "In Progress"}
                            </td>
                            <td className="px-4 py-2 border-b dark:border-dark-border">
                              <div className="flex gap-2">
                                {onEditLoan && (
                                  <button
                                    onClick={() => onEditLoan(loan)}
                                    className="px-2 py-1 rounded bg-blue-600 dark:bg-blue-500 text-white text-xs hover:bg-blue-700 dark:hover:bg-blue-400"
                                  >
                                    Edit
                                  </button>
                                )}
                                <button
                                  onClick={() => setDeleteLoanTarget(loan)}
                                  onPointerDown={stopAllPropagation}
                                  className="px-2 py-1 rounded bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                                >
                                  <Trash2Icon className="w-4 h-4 text-red-500" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          <AnimatePresence>
                            {isExpanded && loanInstallments.length > 0 && (
                              <motion.tr
                                id={loanInstallmentsId}
                                initial="hidden"
                                animate="visible"
                                exit="hidden"
                                variants={installmentRowVariants}
                              >
                                <td
                                  colSpan={11}
                                  className="px-4 py-3 bg-indigo-50/30 dark:bg-indigo-900/20"
                                >
                                  <motion.div
                                    className="space-y-2"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    transition={{ delay: 0.1 }}
                                  >
                                    <h5 className="text-sm font-semibold text-gray-700 dark:text-dark-text mb-2">
                                      Installments Paid:
                                    </h5>
                                    <div className="space-y-1">
                                      {loanInstallments.map((inst) => (
                                        <div
                                          key={inst.id}
                                          className="flex items-center justify-between p-2 bg-white dark:bg-slate-800 rounded border border-gray-200 dark:border-dark-border text-sm"
                                        >
                                          <div className="flex items-center gap-4">
                                            <span className="font-medium text-gray-700 dark:text-dark-text">
                                              #{inst.installment_number}
                                            </span>
                                            <span className="text-gray-600 dark:text-dark-muted">
                                              {formatDate(inst.date)}
                                            </span>
                                            <span className="text-gray-600 dark:text-dark-muted">
                                              Receipt: {inst.receipt_number}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <span className="font-semibold text-green-600 dark:text-green-400">
                                              {formatCurrency(inst.amount)}
                                              {inst.late_fee &&
                                                inst.late_fee > 0 && (
                                                  <span className="ml-1 text-xs text-orange-500">
                                                    (+
                                                    {formatCurrency(
                                                      inst.late_fee,
                                                    )}{" "}
                                                    late)
                                                  </span>
                                                )}
                                            </span>
                                            {onEditInstallment && (
                                              <motion.button
                                                onClick={() =>
                                                  onEditInstallment(inst)
                                                }
                                                onMouseDown={(e) =>
                                                  e.stopPropagation()
                                                }
                                                onTouchStart={(e) =>
                                                  e.stopPropagation()
                                                }
                                                onPointerDown={
                                                  stopAllPropagation
                                                }
                                                className="px-2 py-1 rounded bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
                                                whileHover={{ scale: 1.02 }}
                                                whileTap={{ scale: 0.98 }}
                                              >
                                                Edit
                                              </motion.button>
                                            )}
                                            <motion.button
                                              onClick={() =>
                                                setDeleteInstTarget(inst)
                                              }
                                              onMouseDown={(e) =>
                                                e.stopPropagation()
                                              }
                                              onTouchStart={(e) =>
                                                e.stopPropagation()
                                              }
                                              onPointerDown={stopAllPropagation}
                                              className="px-2 py-1 rounded bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                                              whileHover={{ scale: 1.02 }}
                                              whileTap={{ scale: 0.98 }}
                                            >
                                              <Trash2Icon className="w-4 h-4 text-red-500" />
                                            </motion.button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </motion.div>
                                </td>
                              </motion.tr>
                            )}
                          </AnimatePresence>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>

                {/* Mobile Cards */}
                <div className="md:hidden space-y-3">
                  {loans.map((loan, idx) => {
                    const loanInstallments =
                      installmentsByLoanId.get(loan.id) || [];
                    const { amountPaid, totalRepayable, balance, isPaidOff } =
                      calculateLoanMetrics(loan, installmentsByLoanId);
                    const isExpanded = expandedLoanId === loan.id;
                    const loanInstallmentsId = `loan-installments-${loan.id}`;

                    return (
                      <div
                        key={loan.id}
                        className="p-3 bg-gray-50 dark:bg-slate-800 rounded-lg border border-gray-200 dark:border-dark-border"
                      >
                        <div className="flex justify-between items-start mb-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLoanId(isExpanded ? null : loan.id)
                            }
                            aria-expanded={isExpanded}
                            aria-controls={loanInstallmentsId}
                            aria-label={`${isExpanded ? "Collapse" : "Expand"} installments for loan #${idx + 1}`}
                            className="inline-flex min-h-10 min-w-10 items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-500 dark:text-dark-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70"
                          >
                            <span>{isExpanded ? "▼" : "▶"}</span>
                            <span>#{idx + 1}</span>
                          </button>
                          <div
                            className={`text-xs font-semibold px-2 py-1 rounded ${isPaidOff ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400"}`}
                          >
                            {isPaidOff ? "Paid Off" : "In Progress"}
                          </div>
                        </div>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Date:
                            </span>
                            <span className="font-medium dark:text-dark-text">
                              {formatDate(loan.payment_date)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Loan Amount:
                            </span>
                            <span className="font-medium dark:text-dark-text">
                              {formatCurrency(loan.original_amount)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Interest:
                            </span>
                            <span className="font-medium dark:text-dark-text">
                              {formatCurrency(loan.interest_amount)}
                            </span>
                          </div>
                          <div className="flex justify-between border-t dark:border-dark-border pt-2">
                            <span className="text-gray-600 dark:text-dark-muted font-semibold">
                              Total Repayable:
                            </span>
                            <span className="font-bold dark:text-dark-text">
                              {formatCurrency(totalRepayable)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Paid:
                            </span>
                            <span className="font-medium text-green-600 dark:text-green-400">
                              {formatCurrency(amountPaid)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Balance:
                            </span>
                            <span className="font-medium text-red-600 dark:text-red-400">
                              {formatCurrency(balance)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Installments:
                            </span>
                            <span className="font-medium dark:text-dark-text">
                              {loanInstallments.length}/{loan.total_instalments}
                            </span>
                          </div>
                          {loan.check_number && (
                            <div className="flex justify-between">
                              <span className="text-gray-600 dark:text-dark-muted">
                                Check #:
                              </span>
                              <span className="font-medium dark:text-dark-text">
                                {loan.check_number}
                              </span>
                            </div>
                          )}
                        </div>

                        <AnimatePresence>
                          {isExpanded && loanInstallments.length > 0 && (
                            <motion.div
                              id={loanInstallmentsId}
                              className="mt-3 pt-3 border-t dark:border-dark-border space-y-2"
                              initial="hidden"
                              animate="visible"
                              exit="hidden"
                              variants={installmentCardVariants}
                            >
                              <h5 className="text-xs font-semibold text-gray-700 dark:text-dark-text">
                                Installments Paid:
                              </h5>
                              <motion.div
                                className="space-y-1"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                transition={{ delay: 0.1 }}
                              >
                                {loanInstallments.map((inst) => (
                                  <div
                                    key={inst.id}
                                    className="flex items-start justify-between p-2 bg-white dark:bg-slate-700/50 rounded border border-gray-200 dark:border-dark-border text-xs"
                                  >
                                    <div className="flex-1">
                                      <div className="font-medium text-gray-700 dark:text-dark-text">
                                        Installment #{inst.installment_number}
                                      </div>
                                      <div className="text-gray-600 dark:text-dark-muted mt-1">
                                        {formatDate(inst.date)}
                                      </div>
                                      <div className="text-gray-600 dark:text-dark-muted">
                                        Receipt: {inst.receipt_number}
                                      </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                      <span className="font-semibold text-green-600 dark:text-green-400">
                                        {formatCurrency(inst.amount)}
                                      </span>
                                      {inst.late_fee && inst.late_fee > 0 && (
                                        <span className="text-xs text-orange-500">
                                          +{formatCurrency(inst.late_fee)} late
                                        </span>
                                      )}
                                      <div className="flex gap-1">
                                        {onEditInstallment && (
                                          <motion.button
                                            onClick={() =>
                                              onEditInstallment(inst)
                                            }
                                            onMouseDown={(e) =>
                                              e.stopPropagation()
                                            }
                                            onTouchStart={(e) =>
                                              e.stopPropagation()
                                            }
                                            onPointerDown={stopAllPropagation}
                                            className="min-h-12 px-3 py-3 rounded bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors text-xs"
                                            aria-label={`Edit installment #${inst.installment_number}`}
                                            whileHover={{ scale: 1.02 }}
                                            whileTap={{ scale: 0.98 }}
                                          >
                                            Edit
                                          </motion.button>
                                        )}
                                        <motion.button
                                          onClick={() =>
                                            setDeleteInstTarget(inst)
                                          }
                                          onMouseDown={(e) =>
                                            e.stopPropagation()
                                          }
                                          onTouchStart={(e) =>
                                            e.stopPropagation()
                                          }
                                          onPointerDown={stopAllPropagation}
                                          className="w-12 h-12 inline-flex items-center justify-center rounded bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                                          aria-label={`Delete installment #${inst.installment_number}`}
                                          whileHover={{ scale: 1.02 }}
                                          whileTap={{ scale: 0.98 }}
                                        >
                                          <Trash2Icon className="w-3 h-3 text-red-500" />
                                        </motion.button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </motion.div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        <div className="flex gap-2 mt-3 pt-3 border-t dark:border-dark-border">
                          {onEditLoan && (
                            <button
                              onClick={() => onEditLoan(loan)}
                              onMouseDown={(e) => e.stopPropagation()}
                              onTouchStart={(e) => e.stopPropagation()}
                              onPointerDown={stopAllPropagation}
                              className="flex-1 min-h-12 px-4 py-3 rounded bg-blue-600 dark:bg-blue-500 text-white text-sm hover:bg-blue-700 dark:hover:bg-blue-400"
                              aria-label={`Edit loan #${idx + 1}`}
                            >
                              Edit
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteLoanTarget(loan)}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onPointerDown={stopAllPropagation}
                            className="w-12 h-12 inline-flex items-center justify-center rounded-md bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                            aria-label={`Delete loan #${idx + 1}`}
                          >
                            <Trash2Icon className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-gray-500 dark:text-dark-muted">
                No loan records for this customer.
              </p>
            )}
          </GlassCard>
              </motion.div>

              <motion.div
                ref={subscriptionsSectionRef}
                id="customer-section-subscriptions"
                className={`${mobileActiveSection === null || mobileActiveSection === "subscriptions" ? "block" : "hidden"} lg:block mb-3 sm:mb-6 scroll-mt-24`}
                variants={panelChildVariants}
              >
          {/* Subscriptions Section */}
          <GlassCard
            className="w-full !p-3 sm:!p-6 dark:bg-dark-card dark:border-dark-border transition-all duration-300 hover:shadow-[0_18px_45px_-28px_rgba(6,182,212,0.5)]"
            disable3D
          >
            <h3 className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 mb-3 sm:mb-4 text-base sm:text-2xl font-semibold dark:text-dark-text">
              <div className="flex items-center gap-2 sm:gap-3">
                <HistoryIcon className="w-5 h-5 sm:w-6 sm:h-6" />
                <span>Subscriptions</span>
              </div>
              {subscriptions.length > 0 && (
                <span className="text-xs sm:text-lg font-normal text-cyan-600 dark:text-cyan-400 sm:ml-auto order-3 sm:order-none">
                  (Total:{" "}
                  {formatCurrency(
                    subscriptions.reduce((acc, sub) => acc + sub.amount, 0),
                  )}
                  )
                </span>
              )}
              <div className="ml-auto sm:ml-0">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRecordSubscription(true);
                  }}
                  className="hidden md:inline-flex px-3 py-2 sm:py-1 rounded-lg bg-gradient-to-r from-cyan-600 to-sky-600 text-white text-xs sm:text-sm hover:from-cyan-500 hover:to-sky-500 shadow-[0_10px_24px_-14px_rgba(6,182,212,0.8)] font-semibold"
                >
                  Record Subscription
                </button>
              </div>
            </h3>
            {subscriptions.length > 0 ? (
              <div className="overflow-x-auto">
                {/* Desktop Table */}
                <table className="min-w-full border-collapse hidden md:table">
                  <thead>
                    <tr className="bg-gray-100/70 dark:bg-slate-700">
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        #
                      </th>
                      <th
                        onClick={toggleDateSort}
                        className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text cursor-pointer hover:bg-gray-200/50 dark:hover:bg-slate-600/50 transition-colors"
                      >
                        Date{" "}
                        {subscriptionSortBy === "date" &&
                          (subscriptionSortOrder === "desc" ? "↓" : "↑")}
                      </th>
                      <th
                        onClick={toggleAmountSort}
                        className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text cursor-pointer hover:bg-gray-200/50 dark:hover:bg-slate-600/50 transition-colors"
                      >
                        Amount{" "}
                        {subscriptionSortBy === "amount" &&
                          (subscriptionSortOrder === "desc" ? "↓" : "↑")}
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Late Fee
                      </th>
                      <th
                        onClick={toggleReceiptSort}
                        className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text cursor-pointer hover:bg-gray-200/50 dark:hover:bg-slate-600/50 transition-colors"
                      >
                        Receipt #{" "}
                        {subscriptionSortBy === "receipt" &&
                          (subscriptionSortOrder === "desc" ? "↓" : "↑")}
                      </th>
                      <th className="px-4 py-2 border-b dark:border-dark-border text-left text-sm font-semibold text-gray-600 dark:text-dark-text">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedSubscriptions.map((sub, idx) => (
                      <tr
                        key={sub.id}
                        className="even:bg-gray-50/50 hover:bg-cyan-50/50 transition-colors dark:even:bg-slate-700/50 dark:hover:bg-cyan-900/30"
                      >
                        <td className="px-4 py-2 border-b dark:border-dark-border font-medium text-sm text-gray-700 dark:text-dark-text">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                          {formatDate(sub.date)}
                        </td>
                        <td className="px-4 py-2 border-b dark:border-dark-border font-semibold text-cyan-600 dark:text-cyan-400">
                          {formatCurrency(sub.amount)}
                        </td>
                        <td className="px-4 py-2 border-b dark:border-dark-border text-orange-600 dark:text-orange-400">
                          {sub.late_fee ? formatCurrency(sub.late_fee) : "-"}
                        </td>
                        <td className="px-4 py-2 border-b dark:border-dark-border dark:text-dark-muted">
                          {sub.receipt || "-"}
                        </td>
                        <td className="px-4 py-2 border-b dark:border-dark-border">
                          <div className="flex gap-2">
                            {onEditSubscription && (
                              <button
                                onClick={() => onEditSubscription(sub)}
                                onMouseDown={(e) => e.stopPropagation()}
                                onTouchStart={(e) => e.stopPropagation()}
                                onPointerDown={stopAllPropagation}
                                className="px-2 py-1 rounded bg-blue-600 dark:bg-blue-500 text-white text-xs hover:bg-blue-700 dark:hover:bg-blue-400"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              onClick={() => setDeleteSubTarget(sub)}
                              className="p-1 rounded-full hover:bg-red-500/10 dark:hover:bg-red-900/30 transition-colors"
                            >
                              <Trash2Icon className="w-4 h-4 text-red-500" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Mobile Cards */}
                <div className="md:hidden space-y-3">
                  {sortedSubscriptions.map((sub, idx) => (
                    <div
                      key={sub.id}
                      className="p-3 bg-gray-50 dark:bg-slate-800 rounded-lg border border-gray-200 dark:border-dark-border"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="text-xs text-gray-500 dark:text-dark-muted">
                          #{idx + 1}
                        </div>
                      </div>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Date:
                          </span>
                          <span className="font-medium dark:text-dark-text">
                            {formatDate(sub.date)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Amount:
                          </span>
                          <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                            {formatCurrency(sub.amount)}
                          </span>
                        </div>
                        {sub.late_fee && sub.late_fee > 0 && (
                          <div className="flex justify-between">
                            <span className="text-gray-600 dark:text-dark-muted">
                              Late Fee:
                            </span>
                            <span className="font-medium text-orange-600 dark:text-orange-400">
                              {formatCurrency(sub.late_fee)}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Receipt #:
                          </span>
                          <span className="font-medium dark:text-dark-text">
                            {sub.receipt || "-"}
                          </span>
                        </div>
                      </div>
                      <div className="flex gap-2 mt-3 pt-3 border-t dark:border-dark-border">
                        {onEditSubscription && (
                          <button
                            onClick={() => onEditSubscription(sub)}
                            className="flex-1 min-h-12 px-4 py-3 rounded bg-blue-600 dark:bg-blue-500 text-white text-sm hover:bg-blue-700 dark:hover:bg-blue-400"
                            aria-label={`Edit subscription #${idx + 1}`}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          onClick={() => setDeleteSubTarget(sub)}
                          className="w-12 h-12 inline-flex items-center justify-center rounded-md bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                          aria-label={`Delete subscription #${idx + 1}`}
                        >
                          <Trash2Icon className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-gray-500 dark:text-dark-muted">
                No subscription records for this customer.
              </p>
            )}
          </GlassCard>
              </motion.div>

              <motion.div
                ref={entriesSectionRef}
                id="customer-section-entries"
                className={`${mobileActiveSection === null || mobileActiveSection === "entries" ? "block" : "hidden"} lg:block scroll-mt-24`}
                variants={panelChildVariants}
              >
          {/* Data Entries Section */}
          <GlassCard
            className="w-full !p-3 sm:!p-6 dark:bg-dark-card dark:border-dark-border transition-all duration-300 hover:shadow-[0_18px_45px_-28px_rgba(236,72,153,0.5)]"
            disable3D
          >
            <div className="mb-3 sm:mb-4">
              <h3 className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-base sm:text-2xl font-semibold text-pink-700 dark:text-pink-400">
                <span>Expenditures</span>
                <div className="ml-auto sm:ml-0 w-full sm:w-auto">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowRecordDataEntry(true);
                    }}
                    className="hidden md:inline-flex w-full sm:w-auto px-3 py-2 sm:py-1 rounded-lg bg-gradient-to-r from-pink-600 to-fuchsia-600 text-white text-xs sm:text-sm hover:from-pink-500 hover:to-fuchsia-500 shadow-[0_10px_24px_-14px_rgba(236,72,153,0.85)] font-semibold"
                  >
                    Record Entry
                  </button>
                </div>
              </h3>
            </div>
            {sortedDataEntries.length > 0 ? (
              <div>
                {/* Desktop Table/Grid View */}
                <div className="hidden md:block space-y-2">
                  {/* Header */}
                  <div className="grid grid-cols-12 gap-4 px-4 py-2 text-xs font-bold tracking-wider text-pink-700 dark:text-pink-400 uppercase bg-pink-50 dark:bg-pink-900/20 rounded-lg w-full">
                    <div className="col-span-2 text-left">Date</div>
                    <div className="col-span-2 text-center">Type</div>
                    <div className="col-span-2 text-right">Amount</div>
                    <div className="col-span-2 text-center">Receipt #</div>
                    <div className="col-span-2 text-left">Notes</div>
                    <div className="col-span-2 text-right">Actions</div>
                  </div>
                  {/* Rows */}
                  {sortedDataEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="grid grid-cols-12 gap-4 px-4 py-2 text-sm items-start border-b border-pink-100 dark:border-pink-900/30 last:border-b-0 w-full"
                    >
                      <div className="col-span-2 text-left text-gray-700 dark:text-dark-text">
                        {formatDate(entry.date)}
                      </div>
                      <div className="col-span-2 text-center">
                        {entry.type === "savings" || entry.subtype === "Mutual Funds" ? (
                          <span className="inline-block px-2 py-1 text-xs font-semibold text-cyan-700 bg-cyan-100 rounded-full dark:bg-cyan-900/30 dark:text-cyan-300">
                            Savings
                          </span>
                        ) : entry.type === "credit" ? (
                          <span className="inline-block px-2 py-1 text-xs font-semibold text-green-700 bg-green-100 rounded-full dark:bg-green-900/30 dark:text-green-400">
                            Credit
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-1 text-xs font-semibold text-red-700 bg-red-100 rounded-full dark:bg-red-900/30 dark:text-red-400">
                            {entry.subtype || "-"} - {entry.payment_method || "-"}
                          </span>
                        )}
                      </div>
                      <div
                        className={`col-span-2 font-bold text-right ${entry.type === "savings" || entry.subtype === "Mutual Funds" ? "text-cyan-700 dark:text-cyan-300" : entry.type === "credit" ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
                      >
                        {entry.type === "credit" ? "+" : entry.type === "savings" || entry.subtype === "Mutual Funds" ? "" : "-"}
                        {formatCurrency(entry.amount)}
                      </div>
                      <div className="col-span-2 text-center text-gray-600 dark:text-dark-muted">
                        {entry.receipt_number}
                      </div>
                      <div className="col-span-2 text-left text-gray-600 dark:text-dark-muted">
                        <div
                          ref={(el) => (noteRefs.current[entry.id] = el)}
                          onClick={() => handleNoteClick(entry.id)}
                          className="cursor-pointer"
                        >
                          <motion.p
                            initial="collapsed"
                            animate={
                              expandedNoteId === entry.id
                                ? "expanded"
                                : "collapsed"
                            }
                            variants={noteVariants}
                            className={
                              expandedNoteId !== entry.id ? "truncate" : ""
                            }
                          >
                            {entry.notes || "-"}
                          </motion.p>
                        </div>
                      </div>
                      <div className="col-span-2 text-right flex gap-1 justify-end">
                        <motion.button
                          onClick={() => setEditingDataEntry(entry)}
                          className="px-2 py-1 rounded text-xs bg-blue-600 text-white hover:bg-blue-700"
                          aria-label="Edit data entry"
                          variants={buttonVariants}
                          initial="idle"
                          whileHover="hover"
                          whileTap="tap"
                        >
                          Edit
                        </motion.button>
                        <motion.button
                          onClick={() => setDeleteDataEntryTarget(entry)}
                          className="p-1 rounded hover:bg-red-500/10 transition-colors"
                          aria-label="Delete data entry"
                          variants={buttonVariants}
                          initial="idle"
                          whileHover="hover"
                          whileTap="tap"
                        >
                          <Trash2Icon className="w-4 h-4 text-red-500" />
                        </motion.button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Mobile Cards View */}
                <div className="md:hidden space-y-3">
                  {sortedDataEntries.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="p-3 bg-pink-50 dark:bg-pink-900/10 rounded-lg border border-pink-200 dark:border-pink-900/30"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="text-xs text-gray-500 dark:text-dark-muted">
                          #{idx + 1}
                        </div>
                        <div>
                          {entry.type === "savings" || entry.subtype === "Mutual Funds" ? (
                          <span className="inline-block px-2 py-1 text-xs font-semibold text-cyan-700 bg-cyan-100 rounded-full dark:bg-cyan-900/30 dark:text-cyan-300">
                            Savings
                          </span>
                        ) : entry.type === "credit" ? (
                            <span className="inline-block px-2 py-1 text-xs font-semibold text-green-700 bg-green-100 rounded-full dark:bg-green-900/30 dark:text-green-400">
                              Credit
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-1 text-xs font-semibold text-red-700 bg-red-100 rounded-full dark:bg-red-900/30 dark:text-red-400">
                              {entry.subtype || "-"} - {entry.payment_method || "-"}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Date:
                          </span>
                          <span className="font-medium dark:text-dark-text">
                            {formatDate(entry.date)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Amount:
                          </span>
                          <span
                            className={`font-bold ${entry.type === "savings" || entry.subtype === "Mutual Funds" ? "text-cyan-700 dark:text-cyan-300" : entry.type === "credit" ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
                          >
                            {entry.type === "credit" ? "+" : entry.type === "savings" || entry.subtype === "Mutual Funds" ? "" : "-"}
                            {formatCurrency(entry.amount)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-600 dark:text-dark-muted">
                            Receipt #:
                          </span>
                          <span className="font-medium dark:text-dark-text">
                            {entry.receipt_number}
                          </span>
                        </div>
                        {entry.notes && (
                          <div className="pt-2 border-t border-pink-200 dark:border-pink-900/30">
                            <span className="text-gray-600 dark:text-dark-muted text-xs font-semibold">
                              Notes:
                            </span>
                            <div
                              ref={(el) => (noteRefs.current[entry.id] = el)}
                              onClick={() => handleNoteClick(entry.id)}
                              className="cursor-pointer mt-1"
                            >
                              <motion.p
                                initial="collapsed"
                                animate={
                                  expandedNoteId === entry.id
                                    ? "expanded"
                                    : "collapsed"
                                }
                                variants={noteVariants}
                                className={`text-gray-700 dark:text-dark-text text-sm ${expandedNoteId !== entry.id ? "line-clamp-2" : ""}`}
                              >
                                {entry.notes}
                              </motion.p>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2 mt-3 pt-3 border-t border-pink-200 dark:border-pink-900/30">
                        <motion.button
                          onClick={() => setEditingDataEntry(entry)}
                          className="flex-1 min-h-12 px-4 py-3 rounded bg-blue-600 text-white text-xs hover:bg-blue-700"
                          aria-label="Edit"
                          variants={buttonVariants}
                          initial="idle"
                          whileHover="hover"
                          whileTap="tap"
                        >
                          Edit
                        </motion.button>
                        <motion.button
                          onClick={() => setDeleteDataEntryTarget(entry)}
                          className="w-12 h-12 inline-flex items-center justify-center rounded-md bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                          aria-label="Delete data entry"
                          variants={buttonVariants}
                          initial="idle"
                          whileHover="hover"
                          whileTap="tap"
                        >
                          <Trash2Icon className="w-4 h-4" />
                        </motion.button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-gray-500 dark:text-dark-muted">
                No Expenditures for this customer
              </p>
            )}
          </GlassCard>
              </motion.div>
            </motion.section>
          </div>
        </div>

        <AnimatePresence>
          {showRecordLoan && (
            <RecordLoanModal
              key="record-loan"
              customer={customer}
              onClose={() => setShowRecordLoan(false)}
              hasOngoingLoan={hasOngoingLoan}
              ongoingLoanId={
                loans.find((l) => isLoanOngoing(l, installmentsByLoanId))?.id || ""
              }
            />
          )}

          {showRecordSubscription && (
            <RecordSubscriptionModal
              key="record-subscription"
              customer={customer}
              onClose={() => setShowRecordSubscription(false)}
            />
          )}

          {showRecordDataEntry && (
            <RecordDataEntryModal
              key="record-dataentry"
              customer={customer}
              onClose={() => setShowRecordDataEntry(false)}
            />
          )}

          {editingDataEntry && (
            <RecordDataEntryModal
              key="edit-dataentry"
              customer={customer}
              dataEntry={editingDataEntry}
              onClose={() => setEditingDataEntry(null)}
            />
          )}
        </AnimatePresence>

        <CustomerDetailMobileActions
          onRecordLoan={() => setShowRecordLoan(true)}
          onRecordSubscription={() => setShowRecordSubscription(true)}
          onRecordDataEntry={() => setShowRecordDataEntry(true)}
        />

        <CustomerDetailBanners
          deleteError={deleteError}
          exportError={exportError}
          exportSuccess={exportSuccess}
          onClearDeleteError={() => setDeleteError(null)}
          onClearExportError={() => setExportError(null)}
          onClearExportSuccess={() => setExportSuccess(null)}
        />
        {/* Delete Loan Confirmation Modal */}
        <DeleteConfirmationModal
          isOpen={!!deleteLoanTarget}
          onClose={() => {
            setDeleteLoanTarget(null);
            setDeleteError(null);
          }}
          onConfirm={confirmDeleteLoan}
          title="Move Loan to Trash?"
          message={
            <>
              Are you sure you want to move the loan from{" "}
              <span className="font-semibold dark:text-dark-text">
                {deleteLoanTarget
                  ? formatDate(deleteLoanTarget.payment_date)
                  : ""}
              </span>{" "}
              to trash? You can restore it later from the Trash page.
            </>
          }
          isDeleting={isDeletingLoan}
          confirmText="Move to Trash"
        />

        {/* Delete Subscription Confirmation Modal */}
        <DeleteConfirmationModal
          isOpen={!!deleteSubTarget}
          onClose={() => {
            setDeleteSubTarget(null);
            setDeleteError(null);
          }}
          onConfirm={confirmDeleteSubscription}
          title="Delete Subscription?"
          message={
            <>
              Are you sure you want to delete the subscription from{" "}
              <span className="font-semibold dark:text-dark-text">
                {deleteSubTarget ? formatDate(deleteSubTarget.date) : ""}
              </span>
              ?
            </>
          }
          isDeleting={isDeletingSubscription}
          confirmText="Delete"
        />

        {/* Delete Installment Confirmation Modal */}
        <DeleteConfirmationModal
          isOpen={!!deleteInstTarget}
          onClose={() => {
            setDeleteInstTarget(null);
            setDeleteError(null);
          }}
          onConfirm={confirmDeleteInstallment}
          title="Delete Installment?"
          message={
            <>
              Are you sure you want to delete installment{" "}
              <span className="font-semibold dark:text-dark-text">
                #{deleteInstTarget?.installment_number}
              </span>
              ?
            </>
          }
          isDeleting={isDeletingInstallment}
          confirmText="Delete"
        />

        {/* Delete Data Entry Confirmation Modal */}
        <DeleteConfirmationModal
          isOpen={!!deleteDataEntryTarget}
          onClose={() => {
            setDeleteDataEntryTarget(null);
            setDeleteError(null);
          }}
          onConfirm={confirmDeleteDataEntry}
          title="Delete Data Entry?"
          message={
            <>
              Are you sure you want to delete the data entry from{" "}
              <span className="font-semibold dark:text-dark-text">
                {deleteDataEntryTarget
                  ? formatDate(deleteDataEntryTarget.date)
                  : ""}
              </span>
              ?
            </>
          }
          isDeleting={isDeletingDataEntry}
          confirmText="Delete"
        />
      </motion.div>
    </motion.div>,
    document.documentElement,
  );
};

export default CustomerDetailModal;
