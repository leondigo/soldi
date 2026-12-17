// "Show me how": short guided tours, one per use case. Plain data; the overlay
// (lib/TourOverlay.svelte) plays them and the Help page lists them.
//
// A step points at an element by its `data-tour` name, never by position, so
// one tour works on the phone and on the desktop. `targets` is tried in order
// and the first one visible on screen wins: list the desktop element and its
// phone stand-in (e.g. an open form, then the "＋ add" that opens it), each with
// its own wording if they need different words. No target found → the bubble
// shows in the middle of the screen, so a redesign degrades a tour, never breaks it.
//
// Tours only point: they never press, type or save anything.

export type Target = { id: string; text?: string };
export type Step = {
  page: string; // route path from lib/navmodel.ts ('' = Dashboard)
  targets?: Target[];
  title: string;
  text: string;
};
export type TourGroup = 'start' | 'routine' | 'special';
export type Tour = {
  id: string;
  group: TourGroup;
  title: string;
  keywords: string; // extra words for the Help page search
  steps: Step[];
};

export const GROUP_LABELS: Record<TourGroup, string> = {
  start: 'Once, at the start',
  routine: 'Every week or month',
  special: 'When it happens',
};

export const tours: Tour[] = [
  {
    id: 'account',
    group: 'start',
    title: 'Add your bank account',
    keywords: 'account bank cash card savings opening balance',
    steps: [
      {
        page: 'accounts',
        title: 'Accounts',
        text: 'One account for each place your money sits: your bank, a savings account, the cash in your wallet. You find this page under Net worth → Accounts.',
      },
      {
        page: 'accounts',
        targets: [
          { id: 'account-form' },
          { id: 'account-add', text: 'Tap “＋ add” to open the form.' },
        ],
        title: 'Name it',
        text: 'Give it a name you recognise, like “N26” or “Cash”, and pick its type.',
      },
      {
        page: 'accounts',
        targets: [{ id: 'account-opening' }, { id: 'account-add' }],
        title: 'Opening balance',
        text: 'What the account held just before the first transaction you will import. Soldi adds every transaction to it, so the balance stays right without you typing it again.',
      },
    ],
  },
  {
    id: 'categories',
    group: 'start',
    title: 'Set up your categories',
    keywords: 'categories groups starter taxonomy',
    steps: [
      {
        page: 'categories',
        targets: [
          { id: 'starter' },
          { id: 'group-form', text: 'You already have categories, so the ready-made set is gone from this page. You can change yours here at any time.' },
        ],
        title: 'Start with a ready-made set',
        text: 'One press loads everyday categories (groceries, rent, salary…) and a few rules. You can rename or archive any of them later.',
      },
      {
        page: 'categories',
        targets: [{ id: 'group-form' }],
        title: 'Or build your own',
        text: 'Groups hold categories: “Home” could hold rent, bills and furniture. Every category is either an expense or an income.',
      },
    ],
  },
  {
    id: 'import',
    group: 'start',
    title: 'Import a bank statement',
    keywords: 'csv import upload bank statement file export',
    steps: [
      {
        page: 'import',
        title: 'Import',
        text: 'Download a statement from your bank’s website as a CSV file, then bring it here. The “+” at the start of the tabs always leads to this page.',
      },
      {
        page: 'import',
        targets: [
          { id: 'import-account' },
          { id: 'import-no-account', text: 'A statement goes into an account, so add one first: see “Add your bank account”.' },
        ],
        title: 'Pick the account',
        text: 'Choose the account this statement belongs to.',
      },
      {
        page: 'import',
        targets: [{ id: 'import-file' }],
        title: 'Choose the file, then Preview',
        text: 'Preview shows every row before anything is saved. Soldi tries to read the file by itself; if it can’t, it asks you once which column is which and remembers it for next time.',
      },
      {
        page: 'import',
        title: 'Importing twice is safe',
        text: 'Rows you already imported are skipped, so an overlapping statement never doubles anything. Whatever the rules can’t sort lands in the Inbox.',
      },
    ],
  },
  {
    id: 'inbox',
    group: 'routine',
    title: 'Sort the Inbox',
    keywords: 'inbox categorize uncategorized sort triage',
    steps: [
      {
        page: 'inbox',
        targets: [{ id: 'inbox-count' }],
        title: 'The Inbox',
        text: 'Every transaction without a category waits here. The number also shows on the Transactions tab.',
      },
      {
        page: 'inbox',
        targets: [
          { id: 'inbox-category' },
          { id: 'inbox-empty', text: 'Nothing to sort right now. After your next import, pick a category for each row here.' },
        ],
        title: 'Pick a category',
        text: 'Choose one and the row leaves the Inbox.',
      },
      {
        page: 'inbox',
        targets: [{ id: 'inbox-rule' }],
        title: 'Never sort it twice',
        text: '“＋rule” teaches Soldi: next time a row from the same shop arrives, it gets this category by itself.',
      },
    ],
  },
  {
    id: 'rules',
    group: 'routine',
    title: 'Make a rule',
    keywords: 'rules automatic pattern categorize payee rename',
    steps: [
      {
        page: 'rules',
        targets: [{ id: 'rule-form' }],
        title: 'A rule',
        text: 'A word to look for in the bank’s description (“netflix”), and the category to give it. Rules never change a category you picked by hand.',
      },
      {
        page: 'rules',
        targets: [{ id: 'rule-test' }],
        title: 'Test it first',
        text: 'Type the word here to see which past transactions it would catch.',
      },
    ],
  },
  {
    id: 'cash',
    group: 'routine',
    title: 'Add cash spending',
    keywords: 'cash add manual transaction expense income enter',
    steps: [
      {
        page: 'transactions',
        targets: [
          { id: 'tx-add-form' },
          { id: 'tx-add', text: 'Press “+ add” (“+” on a phone) to open the form.' },
        ],
        title: 'Add by hand',
        text: 'Date, account, − for an expense or + for an income, the amount, and a category. Use your Cash account for cash.',
      },
      {
        page: 'transactions',
        title: 'Taking cash out',
        text: 'A cash withdrawal is not spending: it is money moving from your bank to your Cash account. Soldi usually spots it when you import; if it misses one, set its Type to “transfer → Cash” in the import preview. Only what you then buy with the cash counts as spending.',
      },
    ],
  },
  {
    id: 'recurring',
    group: 'start',
    title: 'Add rent, salary and subscriptions',
    keywords: 'recurring rent salary subscription monthly fixed repeat',
    steps: [
      {
        page: 'recurring',
        targets: [
          { id: 'recurring-form' },
          { id: 'recurring-add', text: 'Tap “＋ add” to open the form.' },
        ],
        title: 'Things that repeat',
        text: 'Rent, salary, subscriptions: add them once and Soldi knows they’re coming. They fill your budget and the forecast on the Dashboard.',
      },
      {
        page: 'recurring',
        targets: [{ id: 'recurring-suggestions' }],
        title: 'Or let Soldi spot them',
        text: 'After a few imports, payments that repeat show up here. “Track” turns one into a recurring item.',
      },
    ],
  },
  {
    id: 'budget',
    group: 'start',
    title: 'Set a budget',
    keywords: 'budget target limit monthly plan spending',
    steps: [
      {
        page: 'budgets',
        targets: [{ id: 'budget-add' }],
        title: 'A target per category',
        text: 'Pick a category and how much you want to spend on it, per month or per year. Recurring items fill their own category’s line by themselves.',
      },
      {
        page: 'budgets',
        title: 'Plan against reality',
        text: 'Each month shows what you planned next to what really happened, so you see early where it’s drifting.',
      },
    ],
  },
];

export function tourById(id: string): Tour | undefined {
  return tours.find((t) => t.id === id);
}
