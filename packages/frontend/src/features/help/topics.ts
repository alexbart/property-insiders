export interface HelpTopic {
  id: string;
  title: string;
  intro: string;
  steps: readonly string[];
  to: string;
  action: string;
  permissions?: readonly string[];
  roles?: readonly string[];
  note?: string;
  handoverUat?: boolean;
}

export const helpTopics: readonly HelpTopic[] = [
  {
    id: 'account', title: 'Your account', intro: 'Sign in with the email linked to your account.',
    steps: ['Open the portal link Property Insiders gave you and select Sign in after entering your details.',
      'Open Profile from the account menu to review your account. If you need access restored, contact Property Insiders.',
      'On a shared device, use Logout in the account menu when you finish.'],
    to: '/profile', action: 'Open your profile',
  },
  {
    id: 'landlord', title: 'Landlord portfolio and reports', roles: ['LANDLORD'], permissions: ['portfolio:read'],
    intro: 'My portfolio shows properties linked to your landlord account and their occupancy.',
    steps: ['Open Dashboard, then select My properties to see your property report.',
      'Use Search report or the filters to narrow the results. The report tabs also cover occupancy, lease expiries, and ownership projections where available.',
      'If Export CSV is available, use it to save a copy of the current portfolio report.'],
    note: 'A monthly ownership projection is an estimate based on contracts. For collections, payouts, or financial statements, contact Property Insiders. Landlord financial statements are currently disabled.',
    to: '/portfolio/properties', action: 'Open My properties',
  },
  {
    id: 'properties', title: 'Create and organise properties', permissions: ['property:list', 'property:create'],
    intro: 'Start with the property record, then add its buildings and units as applicable.',
    steps: ['Open Property Portfolio and select Add Property.',
      'Enter the property name, classification and location. Review the required fields and ownership information before selecting Create Property.',
      'Open the saved property. Use Add Building or Add Unit where available, and check that each unit is assigned to the right property and building.'],
    to: '/properties', action: 'Open Property Portfolio',
  },
  {
    id: 'landlord-accounts', title: 'Manage landlord records and sign-in', roles: ['ADMIN'], permissions: ['landlord:list', 'landlord:read'],
    intro: 'Keep the landlord record, ownership details, and sign-in access aligned.',
    steps: ['Open Landlords and look for an existing record before adding a new one.',
      'Check the landlord details and confirm the property ownership records and effective dates.',
      'Use the sign-in controls on the landlord detail page if your role permits. Verify the recipient before provisioning or restoring access.',
      'Revoke sign-in when access ends. If the landlord returns, review their identity and ownership before restoring access.'],
    note: 'A landlord login gives access to the supported portfolio tools. Financial disclosure approvals are handled separately.',
    to: '/landlords', action: 'Open Landlords',
  },
  {
    id: 'tenancies', title: 'Manage tenants and leases', roles: ['ADMIN'], permissions: ['tenant:list', 'lease:list'],
    intro: 'Set up the tenant and unit before creating a lease.',
    steps: ['Find the tenant in Tenants or create their profile with the correct contact details.',
      'In Leases, select the tenant and unit. Check the start and end dates, rent and billing details before saving.',
      'For a renewal or termination, open the existing lease and choose the available action. Review the effective dates so occupation and billing stay aligned.'],
    to: '/leases', action: 'Open Leases',
  },
  {
    id: 'portfolio-reports', title: 'Run portfolio reports', roles: ['ADMIN'], permissions: ['portfolio:read'],
    intro: 'Use portfolio reports for property, occupancy and upcoming lease information.',
    steps: ['Open Portfolio reports from Dashboard. Choose the report that answers your question.',
      'Apply the filters and check the Nairobi business date shown above the results.',
      'Select Export CSV when available. Read the filters and report date before sharing the file.'],
    to: '/portfolio/properties', action: 'Open portfolio reports',
  },
  {
    id: 'statements', title: 'Generate an internal financial statement', roles: ['ADMIN'], permissions: ['finance:statement_read'],
    intro: 'Use financial statements to review recorded activity for a selected scope and time period.',
    steps: ['Open Financial Statements and choose the reporting scope. Use the July–June financial-year preset or enter custom dates.',
      'Check the report cutoffs, balances, and any reconciliation warnings. The current financial year runs through today in EAT.',
      'Export the statement if your account permits it. Follow the approved disclosure process before sharing financial information.'],
    to: '/finance/statements', action: 'Open Financial Statements',
  },
  {
    id: 'rent-payments', title: 'Review rent and record payments', roles: ['ADMIN'], permissions: ['finance:read', 'finance:payment_read'],
    intro: 'Check the rent obligation before applying a payment.',
    steps: ['Open Finance and review the tenant, lease, charge period, and balance.',
      'In M-Pesa Payments, confirm the reference and amount against the evidence. Follow the independent confirmation workflow where required.',
      'Check the allocation and any remaining balance before using the receipt or reconciliation tools.'],
    to: '/finance/mpesa', action: 'Open M-Pesa Payments',
  },
  {
    id: 'maintenance', title: 'Report and track maintenance', roles: ['TENANT'], permissions: ['maintenance:own'],
    intro: 'Use My Maintenance to raise an issue for your tenancy.',
    steps: ['Choose your tenancy and describe the issue and its location.',
      'Submit the request, then check its page for updates and messages.'],
    to: '/my-maintenance', action: 'Open My Maintenance',
  },
  {
    id: 'operations', title: 'Manage operational work', roles: ['ADMIN', 'PROPERTY_MANAGER', 'CARETAKER'], permissions: ['operations:dashboard'],
    intro: 'The Operational Dashboard shows the queues available for your assigned properties.',
    steps: ['Select the property and queue you want to review.',
      'Open a maintenance request, work order, or inspection from the available queue.',
      'Review the record and use the action available for your assignment. Add clear notes when sending work for review or referring a defect.'],
    to: '/operational-dashboard', action: 'Open Operational Dashboard',
  },
  {
    id: 'annex-tenant', title: 'Review and sign an Annex 1 handover', roles: ['TENANT'], handoverUat: true,
    intro: 'The notification bell shows an alert when your Annex 1 handover is ready to acknowledge.',
    steps: ['Open Annex 1 handovers from Dashboard or the alert. Select View for the correct lease and version.',
      'Download the issued PDF and review the checklist. Acknowledge receipt and either agree with the condition or select the items you want staff to review.',
      'If you agree, draw your signature, confirm consent and select Sign handover. Return after the agency countersigns to download the signed PDF.'],
    to: '/inspection-handovers', action: 'Open Annex 1 handovers',
  },
  {
    id: 'annex-staff', title: 'Prepare and review Annex 1 handovers',
    roles: ['ADMIN', 'CARETAKER', 'PROPERTY_MANAGER', 'FINANCE_OFFICER'], handoverUat: true,
    intro: 'Annex 1 handovers link the finalised inspection to a lease and preserve each issued version.',
    steps: ['Complete the Annex 1 unit checklist and submit it for independent inspection review. From the finalised record, select Prepare Annex 1 handover and choose the lease.',
      'Enter deposit and goodwill as separate references. Finance verifies the references before an administrator other than the preparer issues the handover.',
      'Open View in the handover register to review the findings, references and available actions. The designated agency signer countersigns after the tenant has signed.'],
    note: 'The handover records references. It does not post charges, payments, refunds or deductions.',
    to: '/inspection-handovers', action: 'Open Annex 1 handovers',
  },
  {
    id: 'users', title: 'Manage user accounts', permissions: ['user:read', 'user:list'],
    intro: 'Use User Management to review accounts, statuses and assigned roles.',
    steps: ['Search for the account by name or email before adding another profile.',
      'If Add User is available, enter the email and choose the roles that match the person’s work. New profiles begin as Pending.',
      'Use the account controls your role permits to review or update access. Use the approved invitation or sign-in process for your environment.'],
    note: 'For a landlord account, use the administrator-managed account controls on the landlord record.',
    to: '/users', action: 'Open User Management',
  },
  {
    id: 'audit', title: 'Review the audit trail', permissions: ['audit:read', 'audit:list'],
    intro: 'Use Audit Logs to trace system actions such as account or record changes.',
    steps: ['Filter by the available action, entity, request ID, or dates.',
      'Check the timestamp, actor, and affected record. Use the request ID when asking for help with a specific action.'],
    to: '/audit-logs', action: 'Open Audit Logs',
  },
  {
    id: 'settings', title: 'Update company details and branding', roles: ['ADMIN'], permissions: ['system:admin'],
    intro: 'Use Settings for the company name, logo, email, phone and address.',
    steps: ['Open Settings and update the company profile. Use an HTTPS image URL for the logo.',
      'Select Save company settings and check the saved details. If another admin changed the profile, reload and review their changes first.'],
    to: '/settings', action: 'Open Settings',
  },
];
