import { NextResponse } from 'next/server';
import dbConnect from '@/lib/db';
import Transaction from '@/models/Transaction';
import { getAuthUser, unauthorized } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { resolveEntityScope, ALL_ENTITIES } from '@/lib/entities';
import Subsidiary from '@/models/Subsidiary';
import Company from '@/models/Company';

export async function GET(req) {
  try {
    await dbConnect();
    const authUser = await getAuthUser(req);
    if (!authUser) return unauthorized();

    const companyId = authUser.companyId;
    if (!companyId) return NextResponse.json({ success: false, message: 'Company required.' }, { status: 400 });

    if (!hasPermission(authUser, 'reports')) {
        return NextResponse.json({ success: false, message: 'Insufficient permissions for reports.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    // Entity scope: 'all' (consolidated), 'parent', or one subsidiary
    const scope = await resolveEntityScope(searchParams.get('entity'), companyId);
    if (scope.error) return NextResponse.json({ success: false, message: scope.error }, { status: scope.status });

    const query = { companyId, status: 'approved', ...scope.filter };
    
    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.createdAt = {
        $gte: new Date(startDate),
        $lte: end
      };
    } else {
        // Default to last 30 days
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        query.createdAt = {
            $gte: thirtyDaysAgo,
            $lte: new Date()
        };
    }

    const transactions = await Transaction.find(query).sort({ createdAt: 1 }).lean();

    let totalRevenue = 0;
    let totalExpense = 0;
    let totalInvestment = 0;

    const chartData = {};

    transactions.forEach(tx => {
        if (tx.type === 'revenue') totalRevenue += tx.amount;
        else if (tx.type === 'expense') totalExpense += tx.amount;
        else if (tx.type === 'investment') totalInvestment += tx.amount;
        
        if (tx.type === 'transfer') return; // Ignore internal transfers for PnL

        const dateKey = new Date(tx.createdAt).toISOString().split('T')[0];
        if (!chartData[dateKey]) {
            chartData[dateKey] = { date: dateKey, revenue: 0, expense: 0, investment: 0 };
        }
        chartData[dateKey][tx.type] += tx.amount;
    });

    const netProfit = totalRevenue - totalExpense;

    // Consolidated view: the same figures broken down per entity (parent first, then subsidiaries)
    let byEntity = null;
    const subsidiaries = scope.scope === ALL_ENTITIES
      ? await Subsidiary.find({ companyId }).select('name code status').sort({ name: 1 }).lean()
      : [];
    if (subsidiaries.length > 0) {
      const company = await Company.findById(companyId).select('name').lean();
      const rows = new Map([['', { id: 'parent', name: company?.name || 'Parent Company', code: null, isParent: true }]]);
      for (const sub of subsidiaries) rows.set(String(sub._id), { id: String(sub._id), name: sub.name, code: sub.code, status: sub.status, isParent: false });
      for (const row of rows.values()) Object.assign(row, { revenue: 0, expense: 0, investment: 0, count: 0 });

      transactions.forEach(tx => {
        const row = rows.get(String(tx.subsidiaryId || ''));
        if (!row) return;
        row.count += 1;
        if (tx.type in { revenue: 1, expense: 1, investment: 1 }) row[tx.type] += tx.amount;
      });
      byEntity = [...rows.values()].map(r => ({ ...r, netProfit: r.revenue - r.expense }));
    }
    const sortedChartData = Object.values(chartData).sort((a, b) => new Date(a.date) - new Date(b.date));

    return NextResponse.json({ 
        success: true, 
        data: {
            metrics: {
                totalRevenue,
                totalExpense,
                totalInvestment,
                netProfit
            },
            chartData: sortedChartData,
            byEntity,
            transactionsCount: transactions.length
        } 
    });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}
