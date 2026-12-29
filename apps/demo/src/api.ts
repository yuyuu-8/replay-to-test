import { hasBug } from './bugs';

export type DealStatus = 'New' | 'In review' | 'Funded' | 'Paid off';

export interface Deal {
  id: number;
  merchant: string;
  status: DealStatus;
  manager: string;
  amount: number;
  balance: number;
  note: string;
}

export interface DealQuery {
  search: string;
  status: DealStatus | null;
  sort: 'none' | 'asc' | 'desc';
  page: number;
}

export interface DealPage {
  rows: Deal[];
  total: number;
}

export interface Settings {
  companyName: string;
  notifications: boolean;
}

interface Db {
  deals: Deal[];
  settings: Settings;
}

export const PAGE_SIZE = 5;
export const STATUSES: DealStatus[] = ['New', 'In review', 'Funded', 'Paid off'];
export const MANAGERS = ['Alice Brown', 'Boris Lee', 'Carla Diaz'];

const SEED: [string, DealStatus, string, number][] = [
  ['Blue Harbor Cafe', 'New', 'Alice Brown', 9500],
  ['Maple Street Dental', 'Funded', 'Boris Lee', 120000],
  ['Northside Auto', 'In review', 'Carla Diaz', 45000],
  ['Blue Ridge Bakery', 'Funded', 'Alice Brown', 18000],
  ['Sunrise Laundry', 'New', 'Boris Lee', 7200],
  ['Corner Pharmacy', 'Funded', 'Carla Diaz', 64000],
  ['Pine Valley Gym', 'New', 'Alice Brown', 31000],
  ['Lakeview Florist', 'In review', 'Boris Lee', 5400],
  ['Old Town Books', 'Funded', 'Carla Diaz', 22500],
  ['Metro Bike Repair', 'New', 'Alice Brown', 12800],
  ['Golden Wok', 'In review', 'Boris Lee', 38000],
  ['Harbor Freight Co', 'New', 'Carla Diaz', 150000],
];

const STORAGE_KEY = 'mini-crm';

// sessionStorage makes every new browser context start from the same data,
// while a full page load inside one session keeps the changes.
function load(): Db {
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) return JSON.parse(saved) as Db;
  return {
    deals: SEED.map(([merchant, status, manager, amount], index) => ({
      id: index + 1,
      merchant,
      status,
      manager,
      amount,
      balance: Math.round(amount * 1.2),
      note: '',
    })),
    settings: { companyName: 'Mini CRM Inc', notifications: false },
  };
}

function save(db: Db): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function listDeals(query: DealQuery): Promise<DealPage> {
  // Short search strings match more rows and answer later, as on a real server.
  await delay(query.search ? Math.max(150, 900 - query.search.length * 150) : 250);
  const needle = query.search.trim().toLowerCase();
  const rows = load().deals.filter(
    (deal) =>
      deal.merchant.toLowerCase().includes(needle) &&
      (query.status === null || deal.status === query.status),
  );
  if (query.sort !== 'none') {
    const direction = query.sort === 'asc' ? 1 : -1;
    rows.sort((a, b) =>
      hasBug('sort-as-text')
        ? direction * String(a.amount).localeCompare(String(b.amount))
        : direction * (a.amount - b.amount),
    );
  }
  const start = (query.page - 1) * PAGE_SIZE;
  return { rows: rows.slice(start, start + PAGE_SIZE), total: rows.length };
}

export async function getDeal(id: number): Promise<Deal | undefined> {
  await delay(200);
  return load().deals.find((deal) => deal.id === id);
}

export async function createDeal(
  input: Pick<Deal, 'merchant' | 'manager' | 'amount'>,
): Promise<void> {
  await delay(400);
  const db = load();
  const id = Math.max(...db.deals.map((deal) => deal.id)) + 1;
  db.deals.unshift({
    ...input,
    id,
    status: 'New',
    balance: Math.round(input.amount * 1.2),
    note: '',
  });
  save(db);
}

export async function updateDeal(id: number, patch: Partial<Deal>): Promise<void> {
  await delay(300);
  const db = load();
  db.deals = db.deals.map((deal) => (deal.id === id ? { ...deal, ...patch } : deal));
  save(db);
}

export async function getSettings(): Promise<Settings> {
  await delay(200);
  return load().settings;
}

export async function saveSettings(settings: Settings): Promise<void> {
  await delay(300);
  const db = load();
  db.settings = hasBug('settings-not-saved')
    ? { ...settings, notifications: db.settings.notifications }
    : settings;
  save(db);
}
