// What GET /command-centre returns.
export type Block<T> =
  { ok: true; updatedAt: string; data: T } | { ok: false; updatedAt: null; error: string };
export type Rows<T> = { rows: T[]; more: boolean };
export interface Decision {
  id: string;
  action: string | null;
  department: string | null;
  recipient: string | null;
  amount: number | null;
  currency: string | null;
  reason: string | null;
  evidence: string | null;
  risk: string | null;
  recommendation: string | null;
  ifDeclined: string | null;
  dueDate: string | null;
  expired: boolean;
  missing: string[];
  version: string;
}
export interface Task {
  id: string;
  title: string | null;
  status: string | null;
  priority: string | null;
  assignee: string | null;
  due: string | null;
  notes: string | null;
}
export interface Lead {
  id: string;
  name: string | null;
  contact: string | null;
  problem: string | null;
  fit: number | null;
  stage: string | null;
  nextStep: string | null;
  nextDate: string | null;
  firstContacted: string | null;
  consent: string | null;
  market: string | null;
  source: string | null;
}
export interface Project {
  id: string;
  name: string | null;
  client: string | null;
  status: string | null;
  health: string | null;
  nextMilestone: string | null;
  blocker: string | null;
  deadline: string | null;
  ledgerProject: string | null;
}
export interface AgentsData {
  paused: boolean;
  departments: { name: string; on: boolean }[];
  runs: {
    id: string;
    title: string | null;
    agent: string | null;
    time: string | null;
    action: string | null;
    result: string | null;
    error: string | null;
  }[];
}
export interface MoneyData {
  sampleData: boolean;
  provisional: boolean;
  latestLedgerEntry: string | null;
  warnings: string[];
  cash: { total: string; awaitingSettlement: string };
  thisMonth: { revenue: string; expenses: string };
  overdue: {
    count: number;
    total: string;
    invoices: { number: string; client: string; currency: string; balance: string; daysOverdue: number }[];
  };
  notYetDue: { count: number; total: string };
  lowest: { week: number; closing: string };
  projects: {
    code: string;
    name: string;
    currency: string;
    contractValue: string;
    marginPercent: number | string | null;
  }[];
}
export interface NotifyData {
  botReady: boolean;
  connected: boolean;
  lastSentAt: string | null;
  lastError: string | null;
  instant: boolean;
  daily: boolean;
  notionToken: string | null;
}
export interface Overview {
  today: string;
  notionConnected: boolean;
  decisions: Block<Rows<Decision>>;
  tasks: Block<Rows<Task>>;
  leads: Block<Rows<Lead>>;
  projects: Block<Rows<Project>>;
  agents: Block<AgentsData>;
  money: Block<MoneyData>;
  notifications: Block<NotifyData>;
}
