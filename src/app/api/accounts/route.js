import { NextResponse } from 'next/server';
import dbConnect from '@/lib/db';
import Account from '@/models/Account';
import { getAuthUser, unauthorized, forbidden } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { resolveEntityScope, resolvePostingEntity, getAccountBalances } from '@/lib/entities';

export async function GET(req) {
  try {
    await dbConnect();

    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();
    if (!hasPermission(authUser, 'accounts', 'create_transaction', 'transactions', 'loans', 'pending_approvals', 'dashboard')) return forbidden('You do not have access to accounts.');

    const companyId = authUser.companyId;
    if (!companyId) {
      return NextResponse.json({ success: false, message: 'Company ID is required' }, { status: 400 });
    }

    // Entity scope: 'all' (every entity's accounts), 'parent', or one subsidiary
    const scope = await resolveEntityScope(new URL(req.url).searchParams.get('entity'), companyId);
    if (scope.error) return NextResponse.json({ success: false, message: scope.error }, { status: scope.status });

    // Accounts and their current balances (from approved transactions, same rules as the dashboard), fetched together
    const [accounts, balances] = await Promise.all([
      Account.find({ companyId, ...scope.filter }).populate('createdBy', 'name').sort({ createdAt: -1 }).lean(),
      getAccountBalances(companyId),
    ]);
    const data = accounts.map(acc => ({ ...acc, balance: balances[String(acc._id)] || 0 }));

    return NextResponse.json({ success: true, data });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    await dbConnect();

    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();
    if (!hasPermission(authUser, 'accounts')) return forbidden('You do not have access to manage accounts.');

    const body = await req.json();
    const { accountNo, acName, bankName, branch, routingNo } = body;
    const userId = authUser._id;
    const companyId = authUser.companyId;

    if (!companyId) {
      return NextResponse.json({ success: false, message: 'Company ID is required' }, { status: 400 });
    }

    // The entity that owns the account (null = parent company)
    const owner = await resolvePostingEntity(body.subsidiaryId, companyId);
    if (owner.error) return NextResponse.json({ success: false, message: owner.error }, { status: owner.status });

    const account = await Account.create({
      subsidiaryId: owner.subsidiaryId,
      accountNo,
      acName,
      bankName,
      branch,
      routingNo,
      createdBy: userId,
      companyId,
    });

    return NextResponse.json({ success: true, data: account }, { status: 201 });
  } catch (error) {
    if (error.code === 11000) {
      return NextResponse.json({ success: false, message: 'Account with this name already exists' }, { status: 400 });
    }
    return NextResponse.json({ success: false, message: error.message }, { status: 400 });
  }
}
