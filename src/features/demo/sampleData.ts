import { bytesToBase64, sha256HexBytes } from '@/lib/crypto';
import { currentMonthKeyIST, formatMonthYear, shiftMonthKey, todayIST } from '@/lib/dates';
import type { Entry, RecurringRule, Slip } from '@/lib/types';

/** Every number and name in this file is made up. */

const PAYSLIP_COUNT = 4;
const NET_SALARY = 58_000;
const NET_SALARY_BEFORE_RAISE = 52_000;

type SampleItem = [day: number, category: string, item: string, amount: number];

const WEEKLY: readonly SampleItem[] = [
  [2, 'Groceries', 'Monthly groceries', 3450],
  [4, 'Transport', 'Petrol', 800],
  [6, 'Food', 'Lunch with team', 420],
  [8, 'Groceries', 'Vegetables and fruit', 560],
  [9, 'Food', 'Tea and snacks', 140],
  [11, 'Entertainment', 'Movie tickets', 640],
  [12, 'Bills Recharge & Fees', 'Electricity bill', 1380],
  [13, 'Transport', 'Auto to station', 160],
  [14, 'Food', 'Dinner out', 980],
  [15, 'Personal Care', 'Haircut', 250],
  [16, 'Groceries', 'Milk and bread', 310],
  [18, 'Transport', 'Petrol', 800],
  [19, 'Food', 'Biryani order', 360],
  [20, 'Groceries', 'Vegetables and fruit', 490],
  [21, 'Food', 'Breakfast', 180],
  [22, 'Transport', 'Metro card', 500],
  [24, 'Food', 'Lunch', 260],
  [26, 'Shopping', 'Household items', 720],
  [27, 'Food', 'Family dinner', 1240],
];

/** One bigger thing each month, so the months and the year chart are not all the same. */
const MONTHLY_EXTRA: readonly SampleItem[] = [
  [17, 'Shopping', 'Winter jacket', 2899],
  [14, 'Gifts & Family', 'Birthday gift', 1800],
  [23, 'Medical', 'Dentist', 1500],
  [10, 'Travel', 'Train tickets home', 2360],
  [21, 'Home & Setup', 'Study lamp', 1450],
  [18, 'Shopping', 'Running shoes', 3299],
  [12, 'Medical', 'Health check-up', 1999],
  [15, 'Gifts & Family', 'Raksha Bandhan gifts', 2200],
  [25, 'Travel', 'Weekend trip', 6400],
  [20, 'Gifts & Family', 'Festival sweets', 2750],
  [8, 'Shopping', 'New clothes', 4150],
  [19, 'Travel', 'Bus tickets', 1780],
];

const FREELANCE_BY_MONTH: Readonly<Record<number, number>> = { 2: 9000, 5: 12500, 8: 7500, 11: 15000 };

function rule(
  id: string,
  category: string,
  item: string,
  amount: number,
  dayOfMonth: number
): Omit<RecurringRule, 'startMonth' | 'lastGenerated'> {
  return { id, type: 'expense', category, item, amount, dayOfMonth, endMonth: '', active: true };
}

const RULES = [
  rule('rec_demo_rent', 'Home & Setup', 'Rent', 14_000, 5),
  rule('rec_demo_sip', 'Savings / Investments', 'Mutual fund SIP', 8_000, 7),
  rule('rec_demo_net', 'Bills Recharge & Fees', 'Home internet', 799, 7),
  rule('rec_demo_gym', 'Gym & Fitness', 'Gym membership', 1_200, 3),
  rule('rec_demo_phone', 'Bills Recharge & Fees', 'Phone recharge', 299, 10),
];

function dateOf(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** Same variation on every load, so the demo looks the same to everyone. */
function vary(amount: number, seed: number): number {
  const wave = Math.sin(seed * 12.9898) * 43758.5453;
  const share = wave - Math.floor(wave);
  return Math.round((amount * (0.82 + share * 0.36)) / 10) * 10;
}

function buildPdf(lines: readonly [size: number, x: number, y: number, text: string][]): Uint8Array {
  const text = lines
    .map(([size, x, y, value]) => {
      const safe = value.replace(/[\\()]/g, (c) => `\\${c}`);
      return `BT /F1 ${size} Tf ${x} ${y} Td (${safe}) Tj ET`;
    })
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

function buildPayslip(month: string): Uint8Array {
  const rows: readonly [string, string][] = [
    ['Basic pay', 'Rs 30,000'],
    ['House rent allowance', 'Rs 15,000'],
    ['Special allowance', 'Rs 15,000'],
    ['Provident fund', '- Rs 1,800'],
    ['Professional tax', '- Rs 200'],
  ];
  return buildPdf([
    [20, 60, 760, 'Sample Company'],
    [13, 60, 734, `Payslip for ${formatMonthYear(month)}`],
    ...rows.flatMap(([label, value], i): [number, number, number, string][] => [
      [12, 60, 680 - i * 28, label],
      [12, 420, 680 - i * 28, value],
    ]),
    [15, 60, 520, 'Net pay'],
    [15, 420, 520, 'Rs 58,000'],
    [10, 60, 470, 'Made for the Paisa demo. Not a real payslip.'],
  ]);
}

export interface SampleData {
  entries: Entry[];
  recurring: RecurringRule[];
  slips: Slip[];
  slipFiles: Map<string, string>;
}

export async function buildSampleData(): Promise<SampleData> {
  const today = todayIST();
  const thisMonth = currentMonthKeyIST();
  // All of last year plus this year so far, so the year page compares like with like.
  const lastYear = Number(thisMonth.slice(0, 4)) - 1;
  const months = Array.from({ length: 12 + Number(thisMonth.slice(5)) }, (_, i) =>
    shiftMonthKey(`${lastYear}-01`, i)
  );
  const raiseMonth = `${lastYear}-07`;
  const syncedAt = new Date().toISOString();
  const entries: Entry[] = [];

  const add = (
    id: string,
    month: string,
    day: number,
    type: Entry['type'],
    category: string,
    item: string,
    amount: number,
    recurringId = ''
  ) => {
    const date = dateOf(month, day);
    if (date > today) return;
    const at = `${date}T06:30:00.000Z`;
    entries.push({
      id, date, type, category, item, amount, note: '', recurringId,
      createdAt: at, updatedAt: at, deleted: false, syncedAt,
    });
  };

  months.forEach((month, m) => {
    const calendarMonth = Number(month.slice(5));
    const salary = month < raiseMonth ? NET_SALARY_BEFORE_RAISE : NET_SALARY;
    add(`demo_salary_${month}`, month, 1, 'income', 'Salary', 'Salary', salary);

    const freelance = FREELANCE_BY_MONTH[calendarMonth];
    if (freelance) {
      add(`demo_free_${month}`, month, 13, 'income', 'Freelance', 'Logo design work', freelance);
    }

    WEEKLY.forEach(([day, category, item, amount], i) => {
      add(`demo_${month}_${i}`, month, day, 'expense', category, item, vary(amount, m * 31 + i + 1));
    });

    const extra = MONTHLY_EXTRA[calendarMonth - 1];
    if (extra) {
      const [day, category, item, amount] = extra;
      add(`demo_extra_${month}`, month, day, 'expense', category, item, amount);
    }

    for (const r of RULES) {
      add(`r_${r.id}_${month}`, month, r.dayOfMonth, 'expense', r.category, r.item, r.amount, r.id);
    }
  });

  const recurring = RULES.map((r): RecurringRule => ({
    ...r,
    startMonth: months[0] ?? thisMonth,
    lastGenerated: dateOf(thisMonth, r.dayOfMonth) <= today ? thisMonth : shiftMonthKey(thisMonth, -1),
  }));

  const slipFiles = new Map<string, string>();
  const slips = await Promise.all(
    Array.from({ length: PAYSLIP_COUNT }, async (_, i): Promise<Slip> => {
      const month = shiftMonthKey(thisMonth, -1 - i);
      const creditMonth = shiftMonthKey(month, 1);
      const bytes = buildPayslip(month);
      const id = `slip_demo_${month}`;
      const receivedAt = `${creditMonth}-01T04:30:00.000Z`;
      slipFiles.set(id, bytesToBase64(bytes));
      return {
        id,
        month,
        fileName: `Payslip ${formatMonthYear(month)}.pdf`,
        driveFileId: '',
        size: bytes.byteLength,
        sha256: await sha256HexBytes(bytes.slice().buffer),
        source: 'manual',
        receivedAt,
        updatedAt: receivedAt,
        deleted: false,
        syncedAt,
        entryId: `demo_salary_${creditMonth}`,
      };
    })
  );

  return { entries, recurring, slips, slipFiles };
}
