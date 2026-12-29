export type Status = 'Waiting' | 'In repair' | 'Ready' | 'Picked up';

export interface Order {
  id: number;
  customer: string;
  bike: string;
  status: Status;
  mechanic: string;
  price: number;
  phone: string;
  tags: string[];
  /** `2027-01-31`, or empty while nothing is promised. */
  due: string;
}

export interface Settings {
  reminders: boolean;
  units: 'cm' | 'inch';
}

export interface OrderQuery {
  status: Status | null;
  sort: 'asc' | 'desc' | null;
  first: number;
}

export const PAGE_SIZE = 5;
export const STATUSES: Status[] = ['Waiting', 'In repair', 'Ready', 'Picked up'];
export const TAGS = ['Brakes', 'Gears', 'Wheels', 'Electric', 'Urgent'];

const FIRST = ['Adam', 'Bella', 'Carl', 'Diana', 'Egon', 'Fiona', 'Gustav', 'Helen'];
const LAST = ['Archer', 'Baxter', 'Cole', 'Dunn', 'Ellis'];
/** Long enough for a list that keeps only the visible options in the page. */
export const MECHANICS = LAST.flatMap((last) => FIRST.map((first) => `${first} ${last}`));

const SEED: [string, string, Status, number][] = [
  ['Mira Olsen', 'City bike', 'Waiting', 80],
  ['Tom Becker', 'Road bike', 'In repair', 1250],
  ['Nora Quinn', 'Cargo bike', 'Ready', 640.5],
  ['Ivan Petrov', 'BMX', 'Waiting', 95],
  ['Lucy Hart', 'Folding bike', 'Picked up', 210],
  ['Omar Said', 'Gravel bike', 'Ready', 330],
  ['Greta Lind', 'City bike', 'In repair', 145],
  ['Paul Novak', 'Mountain bike', 'Waiting', 720],
  ['Ada Wolf', 'E-bike', 'Ready', 2100],
  ['Hugo Blanc', 'Road bike', 'Picked up', 60],
  ['Zoe Martin', 'Tandem', 'Waiting', 480],
  ['Emil Sato', 'E-bike', 'Ready', 1890],
];

interface Db {
  orders: Order[];
  settings: Settings;
}

const STORAGE_KEY = 'workshop';

function load(): Db {
  const saved = sessionStorage.getItem(STORAGE_KEY);
  if (saved) return JSON.parse(saved) as Db;
  return {
    orders: SEED.map(([customer, bike, status, price], index) => ({
      id: index + 1,
      customer,
      bike,
      status,
      mechanic: MECHANICS[index % 4]!,
      price,
      phone: '',
      tags: [],
      due: '',
    })),
    settings: { reminders: false, units: 'cm' },
  };
}

const save = (db: Db) => sessionStorage.setItem(STORAGE_KEY, JSON.stringify(db));
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function listOrders({ status, sort, first }: OrderQuery) {
  await delay(300);
  const all = load().orders;
  const rows = all.filter((order) => status === null || order.status === status);
  if (sort) rows.sort((a, b) => (sort === 'asc' ? a.price - b.price : b.price - a.price));
  const count = (wanted: Status) => all.filter((order) => order.status === wanted).length;
  return {
    rows: rows.slice(first, first + PAGE_SIZE),
    total: rows.length,
    counts: STATUSES.map((name) => ({ name, count: count(name) })),
  };
}

export async function updateOrder(id: number, patch: Partial<Order>): Promise<void> {
  await delay(400);
  const db = load();
  db.orders = db.orders.map((order) => (order.id === id ? { ...order, ...patch } : order));
  save(db);
}

export async function deleteOrder(id: number): Promise<void> {
  await delay(300);
  const db = load();
  save({ ...db, orders: db.orders.filter((order) => order.id !== id) });
}

export async function getSettings(): Promise<Settings> {
  await delay(200);
  return load().settings;
}

export async function saveSettings(settings: Settings): Promise<void> {
  await delay(300);
  save({ ...load(), settings });
}
