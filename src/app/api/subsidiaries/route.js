import { NextResponse } from 'next/server';
import dbConnect from '@/lib/db';
import Subsidiary from '@/models/Subsidiary';
import Company from '@/models/Company';
import Account from '@/models/Account';
import Transaction from '@/models/Transaction';
import AuditLog from '@/models/AuditLog';
import { getAuthUser, unauthorized, forbidden } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getAccountBalances, suggestEntityCode, ENTITY_CODE_PATTERN } from '@/lib/entities';
import { pickSubsidiaryFields, validateSubsidiaryFields, findDuplicateSubsidiary } from '@/lib/subsidiaries';

// Fields everyone in the company may see (needed for entity pickers and badges)
const PUBLIC_FIELDS = '_id name code status';

/**
 * GET /api/subsidiaries
 * Returns the group structure: { parent: { name }, subsidiaries: [...] }.
 * Anyone in the company gets names/codes (for posting and filtering). Users with the
 * Subsidiaries page get full details; with ?stats=1 they also get per-entity figures.
 */
export async function GET(req) {
  try {
    await dbConnect();
    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();

    const companyId = authUser.companyId;
    if (!companyId) return NextResponse.json({ success: false, message: 'Company ID is required' }, { status: 400 });

    const isManager = hasPermission(authUser, 'subsidiaries');
    const withStats = isManager && new URL(req.url).searchParams.get('stats') === '1';

    const [company, subsidiaries] = await Promise.all([
      Company.findById(companyId).select('name currency').lean(),
      Subsidiary.find({ companyId })
        .select(isManager ? '-__v' : PUBLIC_FIELDS)
        .sort({ status: 1, name: 1 })
        .lean(),
    ]);

    const data = {
      parent: { name: company?.name || 'Parent Company', currency: company?.currency || 'BDT' },
      subsidiaries,
    };

    if (withStats) data.stats = await buildEntityStats(companyId);

    return NextResponse.json({ success: true, data });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

/** POST /api/subsidiaries: create a subsidiary (Subsidiaries page access required). */
export async function POST(req) {
  try {
    await dbConnect();
    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();
    if (!hasPermission(authUser, 'subsidiaries')) return forbidden('You do not have access to manage subsidiaries.');

    const companyId = authUser.companyId;
    if (!companyId) return NextResponse.json({ success: false, message: 'Company ID is required' }, { status: 400 });

    const body = await req.json();
    const fields = pickSubsidiaryFields(body);
    if (!fields.name) return NextResponse.json({ success: false, message: 'Subsidiary name is required.' }, { status: 400 });

    // Generate a code when none is given, making it unique within the group
    if (!fields.code) {
      const base = suggestEntityCode(fields.name);
      const taken = new Set((await Subsidiary.find({ companyId }).select('code').lean()).map(s => s.code));
      let code = base;
      for (let n = 2; taken.has(code); n++) code = `${base}${n}`;
      fields.code = code;
    }

    const invalid = validateSubsidiaryFields(fields);
    if (invalid) return NextResponse.json({ success: false, message: invalid }, { status: 400 });
    if (!ENTITY_CODE_PATTERN.test(fields.code)) {
      return NextResponse.json({ success: false, message: 'Code must be 2–12 letters, numbers or dashes.' }, { status: 400 });
    }

    const duplicate = await findDuplicateSubsidiary(companyId, fields);
    if (duplicate) return NextResponse.json({ success: false, message: duplicate }, { status: 409 });

    const subsidiary = await Subsidiary.create({ ...fields, companyId, createdBy: authUser._id, status: 'active' });

    await AuditLog.create({
      companyId,
      userId: authUser._id,
      actorName: authUser.name,
      action: 'created_subsidiary',
      entity: 'subsidiary',
      entityId: subsidiary._id,
      entityLabel: `Subsidiary ${subsidiary.name} (${subsidiary.code}) created`,
      newValue: { name: subsidiary.name, code: subsidiary.code, ownershipPercent: subsidiary.ownershipPercent },
      ipAddress: req.headers.get('x-forwarded-for') || '',
      userAgent: req.headers.get('user-agent') || '',
    });

    return NextResponse.json({ success: true, data: subsidiary, message: 'Subsidiary created.' }, { status: 201 });
  } catch (error) {
    if (error.code === 11000) {
      return NextResponse.json({ success: false, message: 'A subsidiary with this code already exists.' }, { status: 409 });
    }
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

/**
 * Figures per entity, keyed by subsidiary id ('parent' for the parent company):
 * balance (sum of its accounts), approved inflow/outflow/investment, transaction, pending and account counts.
 */
async function buildEntityStats(companyId) {
  const [accounts, balances, totals, pending] = await Promise.all([
    Account.find({ companyId }).select('subsidiaryId').lean(),
    getAccountBalances(companyId),
    Transaction.aggregate([
      { $match: { companyId, status: 'approved' } },
      { $group: { _id: { entity: '$subsidiaryId', type: '$type' }, amount: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    Transaction.aggregate([
      { $match: { companyId, status: 'pending' } },
      { $group: { _id: '$subsidiaryId', count: { $sum: 1 } } },
    ]),
  ]);

  const stats = {};
  const entry = (id) => (stats[id ? String(id) : 'parent'] ||= {
    balance: 0, inflow: 0, outflow: 0, investment: 0, transactions: 0, pending: 0, accounts: 0,
  });

  for (const acc of accounts) {
    const e = entry(acc.subsidiaryId);
    e.accounts += 1;
    e.balance += balances[String(acc._id)] || 0;
  }
  for (const t of totals) {
    const e = entry(t._id.entity);
    e.transactions += t.count;
    if (t._id.type === 'revenue') e.inflow += t.amount;
    else if (t._id.type === 'expense') e.outflow += t.amount;
    else if (t._id.type === 'investment') e.investment += t.amount;
  }
  for (const p of pending) entry(p._id).pending += p.count;

  return stats;
}
