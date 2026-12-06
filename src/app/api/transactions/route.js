import { NextResponse } from 'next/server';
import dbConnect from '@/lib/db';
import Transaction from '@/models/Transaction';
import mongoose from 'mongoose';
import User from '@/models/User';
import Account from '@/models/Account';
import AuditLog from '@/models/AuditLog';
import { queueEmail } from '@/lib/mail';
import { getAuthUser, unauthorized, forbidden } from '@/lib/auth';
import { hasPermission, canPickTransactionAccount, isOwner } from '@/lib/permissions';
import { typeLabel } from '@/lib/transactionTypes';
import { resolveEntityScope, resolvePostingEntity, sameEntity } from '@/lib/entities';

export async function GET(req) {
  try {
    await dbConnect();

    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();
    if (!hasPermission(authUser, 'dashboard', 'transactions', 'pending_approvals')) return forbidden('You do not have access to transactions.');

    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get('status') || 'approved';
    const type = searchParams.get('type');
    const search = searchParams.get('search');
    const isAll = searchParams.get('all') === 'true';

    // Always scope to the caller's own company — never trust a client companyId
    const companyId = authUser.companyId;
    const page = parseInt(searchParams.get('page')) || 1;
    const limit = Math.min(parseInt(searchParams.get('limit')) || 20, 5000);
    const skip = (page - 1) * limit;

    let query = {};
    if (companyId) query.companyId = companyId;

    // Entity scope: 'all' (consolidated), 'parent', or one subsidiary
    const scope = await resolveEntityScope(searchParams.get('entity'), companyId);
    if (scope.error) return NextResponse.json({ success: false, message: scope.error }, { status: scope.status });
    Object.assign(query, scope.filter);

    // Support comma separated status: status=approved,rejected or status=all
    if (statusParam === 'all') {
      // no status filter
    } else if (statusParam.includes(',')) {
      query.status = { $in: statusParam.split(',') };
    } else {
      query.status = statusParam;
    }
    
    if (type && type !== 'all') query.type = type;

    // Optional: only transactions that touch one account (as source or destination)
    const accountFilter = searchParams.get('account');
    let accountConditions = [];
    if (accountFilter && mongoose.isValidObjectId(accountFilter)) {
      accountConditions = [{ account: accountFilter }, { toAccount: accountFilter }];
    }

    let searchConditions = [];
    if (search && search.trim()) {
      const safeSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      const matchedUsers = await User.find({
        companyId,
        name: { $regex: safeSearch, $options: 'i' }
      }).select('_id').lean();
      const userIds = matchedUsers.map(u => u._id);

      const matchedAccounts = await Account.find({
        companyId,
        bankName: { $regex: safeSearch, $options: 'i' }
      }).select('_id').lean();
      const accountIds = matchedAccounts.map(a => a._id);

      searchConditions = [
        { description: { $regex: safeSearch, $options: 'i' } },
        { performedBy: { $regex: safeSearch, $options: 'i' } },
      ];

      if (userIds.length > 0) {
        searchConditions.push({ createdBy: { $in: userIds } });
        searchConditions.push({ approvedBy: { $in: userIds } });
      }

      if (accountIds.length > 0) {
        searchConditions.push({ account: { $in: accountIds } });
        searchConditions.push({ toAccount: { $in: accountIds } });
      }

      const num = Number(search.trim().replace(/,/g, ''));
      if (!isNaN(num) && num > 0) {
        searchConditions.push({ amount: num });
      }

      const lower = search.trim().toLowerCase();
      if (['revenue', 'inflow'].includes(lower)) searchConditions.push({ type: 'revenue' });
      if (['expense', 'outflow'].includes(lower)) searchConditions.push({ type: 'expense' });
      if (['investment'].includes(lower)) searchConditions.push({ type: 'investment' });
      if (['transfer'].includes(lower)) searchConditions.push({ type: 'transfer' });
    }

    if (accountConditions.length > 0 && searchConditions.length > 0) {
      query.$and = [{ $or: accountConditions }, { $or: searchConditions }];
    } else if (accountConditions.length > 0) {
      query.$or = accountConditions;
    } else if (searchConditions.length > 0) {
      query.$or = searchConditions;
    }

    let queryChain = Transaction.find(query)
      .populate('createdBy', 'name')
      .populate('approvedBy', 'name')
      .populate('account', 'bankName subsidiaryId')
      .populate('toAccount', 'bankName subsidiaryId')
      .populate('subsidiaryId', 'name code')
      .sort({ date: -1 });

    if (!isAll) {
      queryChain = queryChain.skip(skip).limit(limit);
    }

    const transactions = await queryChain.lean();
    
    const total = await Transaction.countDocuments(query);
    const hasMore = isAll ? false : (total > skip + transactions.length);

    return NextResponse.json({ success: true, data: transactions, hasMore, total });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    await dbConnect();

    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();
    if (!hasPermission(authUser, 'create_transaction')) return forbidden('You do not have access to create transactions.');

    const body = await req.json();
    const { type, amount, description, performedBy } = body;
    // General employees only record Inflow/Outflow and never choose the bank account
    const isGeneral = !canPickTransactionAccount(authUser);
    const account = isGeneral ? undefined : body.account;
    const toAccount = isGeneral ? undefined : body.toAccount;
    // Identity and company come from the verified token, not the request body
    const userId = authUser._id;
    const companyId = authUser.companyId;

    if (!companyId) {
      return NextResponse.json({ success: false, message: 'Company ID is required' }, { status: 400 });
    }

    // Manually recorded transactions; loan disbursements/repayments are created by the loan flow
    const allowedTypes = isGeneral ? ['revenue', 'expense'] : ['revenue', 'expense', 'investment', 'transfer'];
    if (!allowedTypes.includes(type)) {
      return NextResponse.json({ success: false, message: isGeneral ? 'You can only record Inflow or Outflow.' : 'Invalid transaction type.' }, { status: 400 });
    }

    if (!(Number(amount) > 0)) {
      return NextResponse.json({ success: false, message: 'Amount must be greater than 0.' }, { status: 400 });
    }

    if (!description?.trim()) {
      return NextResponse.json({ success: false, message: 'Description is required.' }, { status: 400 });
    }

    if (!isGeneral && !account) {
      return NextResponse.json({ success: false, message: 'Account selection is mandatory' }, { status: 400 });
    }

    if (type === 'transfer' && !toAccount) {
      return NextResponse.json({ success: false, message: 'Destination account is mandatory for transfers' }, { status: 400 });
    }

    if (type === 'transfer' && String(account) === String(toAccount)) {
      return NextResponse.json({ success: false, message: 'Source and destination accounts must be different' }, { status: 400 });
    }

    // Entity the transaction is posted to (null = parent company); must be an active subsidiary of this company
    const posting = await resolvePostingEntity(body.subsidiaryId, companyId);
    if (posting.error) return NextResponse.json({ success: false, message: posting.error }, { status: posting.status });
    const entityName = posting.subsidiary?.name || null;

    // Accounts must belong to the caller's company. The (source) account must belong to the posting entity;
    // a transfer's destination may be another entity's account (intercompany funding).
    const accountIds = isGeneral ? [] : type === 'transfer' ? [account, toAccount] : [account];
    if (accountIds.length) {
      const ownedAccounts = await Account.find({ _id: { $in: accountIds }, companyId }).select('subsidiaryId').lean();
      if (ownedAccounts.length !== accountIds.length) {
        return NextResponse.json({ success: false, message: 'Account not found.' }, { status: 404 });
      }
      const source = ownedAccounts.find(a => String(a._id) === String(account));
      if (!sameEntity(source.subsidiaryId, posting.subsidiaryId)) {
        return NextResponse.json({
          success: false,
          message: `The selected account does not belong to ${entityName || 'the parent company'}. Choose one of its accounts.`,
        }, { status: 400 });
      }
    }

    const transaction = await Transaction.create({
      type,
      amount: Number(amount),
      description,
      performedBy,
      createdBy: userId,
      companyId,
      subsidiaryId: posting.subsidiaryId,
      account,
      toAccount: type === 'transfer' ? toAccount : undefined,
      status: 'pending' // Force pending on creation
    });

    await AuditLog.create({
      companyId,
      userId,
      actorName: authUser.name,
      action: 'created_transaction',
      entity: 'transaction',
      entityId: transaction._id,
      entityLabel: `${typeLabel(type)} transaction of ${amount} created${entityName ? ` for ${entityName}` : ''}`,
      newValue: { type, amount, status: 'pending', subsidiaryId: posting.subsidiaryId },
      ipAddress: req.headers.get('x-forwarded-for') || req.ip || '',
      userAgent: req.headers.get('user-agent') || ''
    });

    // Notify users who have transaction emails enabled
    try {
      const companyUsers = await User.find({ companyId, isActive: true });
      const recipients = companyUsers.filter(u => {
        if (String(u._id) === String(userId)) return false;
        if (isOwner(u)) return u.receiveTransactionEmails !== false;
        return u.receiveTransactionEmails === true;
      });
      const creator = await User.findById(userId);
      
      for (const recipient of recipients) {
        queueEmail({
          to: recipient.email,
          subject: 'Action Required: New Transaction Pending Approval',
          text: `A new ${typeLabel(type)} of BDT ${amount} was recorded by ${creator.name}${entityName ? ` for ${entityName}` : ''}. Description: ${description}`,
          html: `
            <div style="font-family: sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 6px;">
              <h2 style="color: #2563eb;">New Transaction Recorded</h2>
              <p>A new transaction requires your approval:</p>
              <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
                ${entityName ? `<tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Entity:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${entityName}</td></tr>` : ''}
                <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Type:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${typeLabel(type)}</td></tr>
                <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Amount:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">BDT ${amount.toLocaleString()}</td></tr>
                <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Performed By:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${performedBy}</td></tr>
                <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Description:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${description}</td></tr>
                <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Recorded By:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${creator.name}</td></tr>
              </table>
              <div style="margin-top: 30px;">
                <a href="${process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin}/pending" 
                   style="background: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600;">
                  Review Transaction
                </a>
              </div>
            </div>
          `
        });
      }
    } catch (mailError) {
      console.error('Failed to send admin notification:', mailError);
      // We don't fail the transaction if mail fails
    }

    return NextResponse.json({ success: true, data: transaction }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 400 });
  }
}
