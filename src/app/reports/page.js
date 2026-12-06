'use client';
import { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import DashboardLayout from '@/components/Layout/DashboardLayout';
import { hasPermission } from '@/lib/permissions';
import { PieChart, Loader2, Calendar, TrendingUp, TrendingDown, Scale, Wallet, ArrowRight } from 'lucide-react';
import axios from 'axios';
import { useEntities, useEntityScope, entityName, ALL_ENTITIES, setEntityScope } from '@/lib/entityScope';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';
import { Line } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

export default function ReportsPage() {
  const { user, loading: authLoading } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  
  // Date Filters (default: last 30 days)
  const defaultEnd = new Date();
  const defaultStart = new Date();
  defaultStart.setDate(defaultStart.getDate() - 30);
  
  const [startDate, setStartDate] = useState(defaultStart.toISOString().split('T')[0]);
  const [endDate, setEndDate] = useState(defaultEnd.toISOString().split('T')[0]);

  const canView = hasPermission(user, 'reports');
  // Entity in view (header switcher): consolidated, parent or one subsidiary
  const entities = useEntities();
  const [entity, , scopeReady] = useEntityScope();

  useEffect(() => {
    if (authLoading || !canView || !scopeReady) return;
    fetchReportData();
  }, [user, authLoading, entity, scopeReady]);

  const fetchReportData = async () => {
    try {
      setLoading(true);
      const res = await axios.get('/api/reports', {
        params: { startDate, endDate, entity }
      });
      if (res.data.success) {
        setData(res.data.data);
      }
    } catch (err) {
      console.error('Error fetching report data:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleFilterSubmit = (e) => {
    e.preventDefault();
    fetchReportData();
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'BDT' }).format(amount);
  };

  if (!authLoading && !canView) {
    return (
      <DashboardLayout>
        <div className="empty-state">
          <PieChart size={48} className="empty-icon text-slate-300" />
          <h3>Access Denied</h3>
          <p className="text-muted">You do not have permission to view financial reports.</p>
        </div>
      </DashboardLayout>
    );
  }

  // Chart Configuration
  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top',
        align: 'end',
        labels: {
          usePointStyle: true,
          pointStyle: 'circle',
          pointStyleWidth: 10,
          boxHeight: 10,
          padding: 24,
          font: { size: 13, family: 'Inter' },
          color: '#475569',
        },
      },
      tooltip: {
        backgroundColor: '#0f172a',
        padding: 12,
        titleFont: { size: 13, family: 'Inter' },
        bodyFont: { size: 13, family: 'Inter' },
        cornerRadius: 8,
      }
    },
    scales: {
      y: { border: { display: false }, grid: { color: '#f1f5f9' }, ticks: { callback: (val) => '৳' + val.toLocaleString() } },
      x: { border: { display: false }, grid: { display: false } }
    }
  };

  const chartData = {
    labels: data?.chartData.map(d => new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) || [],
    datasets: [
      {
        label: 'Inflow',
        data: data?.chartData.map(d => d.revenue) || [],
        borderColor: '#10b981',
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        borderWidth: 2,
        tension: 0.4,
        fill: true
      },
      {
        label: 'Outflow',
        data: data?.chartData.map(d => d.expense) || [],
        borderColor: '#ef4444',
        backgroundColor: 'rgba(239, 68, 68, 0.05)',
        borderWidth: 2,
        tension: 0.4,
        fill: true
      },
      {
        label: 'Investment',
        data: data?.chartData.map(d => d.investment) || [],
        borderColor: '#6366f1',
        backgroundColor: 'rgba(99, 102, 241, 0.05)',
        borderWidth: 2,
        tension: 0.4,
        fill: true
      }
    ]
  };

  return (
    <DashboardLayout>
      <div className="reports-layout animate-fade-in">
        <div className="card filter-card">
            <form onSubmit={handleFilterSubmit} className="filter-form">
                <div className="toolbar-title">
                    <h2>Financial Reports</h2>
                    <p className="text-muted">
                      {entities.hasSubsidiaries
                        ? (entity === ALL_ENTITIES ? 'Consolidated performance across the group' : `Financial performance of ${entityName(entities, entity)}`)
                        : <>Analyze your company&apos;s financial performance</>}
                    </p>
                </div>
                <div className="filter-group">
                    <label htmlFor="report-start">From</label>
                    <div className="input-with-icon">
                        <Calendar size={16} />
                        <input id="report-start" type="date" className="input-field" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
                    </div>
                </div>
                <div className="filter-arrow"><ArrowRight size={16} className="text-slate-400" /></div>
                <div className="filter-group">
                    <label htmlFor="report-end">To</label>
                    <div className="input-with-icon">
                        <Calendar size={16} />
                        <input id="report-end" type="date" className="input-field" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
                    </div>
                </div>
                <button type="submit" className="btn btn-primary filter-btn" disabled={loading}>
                    {loading ? <Loader2 size={16} className="spinner" /> : 'Generate Report'}
                </button>
            </form>
        </div>

        {loading && !data ? (
            <div className="loading-state py-12">
                <Loader2 size={32} className="spinner mx-auto" />
                <p className="mt-4 text-center text-slate-500">Generating report...</p>
            </div>
        ) : data ? (
            <>
                <div className="metrics-grid">
                    <div className="metric-card">
                        <div className="m-icon-box bg-emerald-100 text-emerald-600"><TrendingUp size={24} /></div>
                        <div className="m-content">
                            <span className="m-label">Total Inflow</span>
                            <span className="m-value">{formatCurrency(data.metrics.totalRevenue)}</span>
                        </div>
                    </div>
                    <div className="metric-card">
                        <div className="m-icon-box bg-rose-100 text-rose-600"><TrendingDown size={24} /></div>
                        <div className="m-content">
                            <span className="m-label">Total Outflow</span>
                            <span className="m-value">{formatCurrency(data.metrics.totalExpense)}</span>
                        </div>
                    </div>
                    <div className="metric-card">
                        <div className="m-icon-box bg-blue-100 text-blue-600"><Scale size={24} /></div>
                        <div className="m-content">
                            <span className="m-label">Net Profit</span>
                            <span className={`m-value ${data.metrics.netProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                                {formatCurrency(data.metrics.netProfit)}
                            </span>
                        </div>
                    </div>
                    <div className="metric-card">
                        <div className="m-icon-box bg-indigo-100 text-indigo-600"><Wallet size={24} /></div>
                        <div className="m-content">
                            <span className="m-label">Total Investments</span>
                            <span className="m-value">{formatCurrency(data.metrics.totalInvestment)}</span>
                        </div>
                    </div>
                </div>

                <div className="card chart-card">
                    <div className="chart-header">
                        <h3>Inflow, Outflow &amp; Investments</h3>
                        <p className="text-muted">Cash flow overview for the selected period</p>
                    </div>
                    <div className="chart-container">
                        {data.chartData.length > 0 ? (
                            <Line data={chartData} options={chartOptions} />
                        ) : (
                            <div className="empty-chart">
                                <p>No transaction data available for this period.</p>
                            </div>
                        )}
                    </div>
                </div>

                {data.byEntity && (
                    <div className="card entity-card">
                        <div className="chart-header">
                            <h3>Performance by Entity</h3>
                            <p className="text-muted">How each company in the group contributed in the selected period</p>
                        </div>
                        <div className="entity-table-wrap">
                            <table className="entity-table">
                                <thead>
                                    <tr>
                                        <th>Entity</th>
                                        <th className="num">Inflow</th>
                                        <th className="num">Outflow</th>
                                        <th className="num">Net Profit</th>
                                        <th className="num">Investment</th>
                                        <th className="num">Records</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.byEntity.map(row => (
                                        <tr key={row.id}>
                                            <td data-label="Entity">
                                                <button
                                                    type="button"
                                                    className="entity-link"
                                                    title={`Show the report for ${row.name} only`}
                                                    onClick={() => setEntityScope(user?._id, row.id)}
                                                >
                                                    {row.name}
                                                </button>
                                                <span className={`entity-tag ${row.isParent ? 'parent' : ''}`}>
                                                    {row.isParent ? 'Parent' : row.code}
                                                </span>
                                                {row.status === 'inactive' && <span className="entity-tag inactive">Inactive</span>}
                                            </td>
                                            <td className="num" data-label="Inflow">{formatCurrency(row.revenue)}</td>
                                            <td className="num" data-label="Outflow">{formatCurrency(row.expense)}</td>
                                            <td className={`num ${row.netProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`} data-label="Net Profit">{formatCurrency(row.netProfit)}</td>
                                            <td className="num" data-label="Investment">{formatCurrency(row.investment)}</td>
                                            <td className="num" data-label="Records">{row.count}</td>
                                        </tr>
                                    ))}
                                </tbody>
                                <tfoot>
                                    <tr>
                                        <td>Group total</td>
                                        <td className="num">{formatCurrency(data.metrics.totalRevenue)}</td>
                                        <td className="num">{formatCurrency(data.metrics.totalExpense)}</td>
                                        <td className={`num ${data.metrics.netProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{formatCurrency(data.metrics.netProfit)}</td>
                                        <td className="num">{formatCurrency(data.metrics.totalInvestment)}</td>
                                        <td className="num">{data.transactionsCount}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>
                )}
            </>
        ) : null}

        <style jsx>{`
            .reports-layout { max-width: var(--page-max-width); margin: 0 auto; }
            .filter-card { padding: 1rem 1.25rem; background: white; border-radius: 6px; border: 1px solid #e2e8f0; margin-bottom: 2rem; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.02); }
            .filter-form { display: flex; align-items: center; gap: 0.75rem; }
            .toolbar-title { flex: 1; min-width: 0; margin-right: 0.5rem; }
            .toolbar-title h2 { font-size: 1.25rem; color: #0f172a; margin: 0 0 0.125rem; font-weight: 800; white-space: nowrap; }
            .toolbar-title p { margin: 0; font-size: 0.8125rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .filter-group { flex: 0 0 200px; display: flex; align-items: center; gap: 0.5rem; }
            .filter-group label { font-size: 0.75rem; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.05em; flex-shrink: 0; }
            .filter-group .input-with-icon { flex: 1; min-width: 0; }
            .filter-btn { flex-shrink: 0; white-space: nowrap; }
            .input-with-icon { position: relative; display: flex; align-items: center; }
            .input-with-icon :global(svg) { position: absolute; left: 12px; color: #94a3b8; pointer-events: none; }
            .input-field { width: 100%; padding: 0.625rem 0.75rem 0.625rem 2.5rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 0.875rem; font-weight: 600; color: #0f172a; transition: all 0.2s; outline: none; }
            .input-field:focus { border-color: #6366f1; background: white; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
            .filter-arrow { display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
            
            .metrics-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1.5rem; margin-bottom: 2rem; }
            .metric-card { display: flex; align-items: center; gap: 1.25rem; padding: 1.5rem; background: white; border-radius: 6px; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.02); }
            .m-icon-box { width: 48px; height: 48px; border-radius: 6px; display: flex; align-items: center; justify-content: center; }
            .m-content { display: flex; flex-direction: column; gap: 0.25rem; }
            .m-label { font-size: 0.75rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
            .m-value { font-size: 1.25rem; font-weight: 900; color: #0f172a; }
            
            .chart-card { padding: 2rem; background: white; border-radius: 6px; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.02); }
            .chart-header { margin-bottom: 2rem; }
            .chart-header h3 { font-size: 1.125rem; font-weight: 800; color: #0f172a; margin-bottom: 0.25rem; }
            .chart-container { height: 400px; width: 100%; position: relative; }
            .entity-card { margin-top: 2rem; padding: 2rem; background: white; border-radius: 6px; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.02); }
            .entity-card .chart-header { margin-bottom: 1.25rem; }
            .entity-table-wrap { overflow-x: auto; }
            .entity-table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
            .entity-table th { text-align: left; padding: 0.75rem 1rem; font-size: 0.6875rem; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; background: #f8fafc; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
            .entity-table td { padding: 0.875rem 1rem; border-bottom: 1px solid #f1f5f9; color: #0f172a; font-weight: 600; white-space: nowrap; }
            .entity-table tfoot td { font-weight: 900; border-top: 2px solid #e2e8f0; border-bottom: none; background: #f8fafc; }
            .entity-table .num { text-align: right; font-variant-numeric: tabular-nums; }
            .entity-link { background: none; border: none; padding: 0; font: inherit; font-weight: 800; color: #0f172a; cursor: pointer; }
            .entity-link:hover { color: #4f46e5; text-decoration: underline; }
            .entity-tag { margin-left: 0.5rem; padding: 0.1rem 0.45rem; border-radius: 4px; font-size: 0.6875rem; font-weight: 800; background: #ede9fe; color: #6d28d9; }
            .entity-tag.parent { background: #f1f5f9; color: #475569; }
            .entity-tag.inactive { background: #fef3c7; color: #b45309; }
            @media (max-width: 640px) {
                .entity-card { padding: 1.25rem; }
                .entity-table thead, .entity-table tfoot { display: none; }
                .entity-table tr { display: block; padding: 0.75rem 0; border-bottom: 1px solid #e2e8f0; }
                .entity-table td { display: flex; justify-content: space-between; gap: 1rem; padding: 0.25rem 0; border: none; white-space: normal; }
                .entity-table td::before { content: attr(data-label); font-size: 0.75rem; font-weight: 700; color: #64748b; }
                .entity-table .num { text-align: right; }
            }
            .empty-chart { height: 100%; display: flex; align-items: center; justify-content: center; color: #94a3b8; font-weight: 600; border: 2px dashed #e2e8f0; border-radius: 6px; background: #f8fafc; }
            
            @media (max-width: 1024px) {
                .metrics-grid { grid-template-columns: repeat(2, 1fr); }
                .filter-form { flex-wrap: wrap; }
                .toolbar-title { flex: 1 1 100%; }
                .filter-group { flex: 1 1 200px; }
            }
            @media (max-width: 640px) {
                .filter-group { flex: 1 1 100%; }
                .filter-group label { width: 2.5rem; }
                .filter-arrow { display: none; }
                .filter-btn { width: 100%; justify-content: center; }
                .metrics-grid { grid-template-columns: 1fr; }
                .chart-container { height: 300px; }
            }
            
            :global(.spinner) { animation: spin 1s linear infinite; }
            @keyframes spin { 100% { transform: rotate(360deg); } }
            
            /* Utility Classes */
            .bg-emerald-100 { background-color: #d1fae5; }
            .text-emerald-600 { color: #059669; }
            .bg-rose-100 { background-color: #ffe4e6; }
            .text-rose-600 { color: #e11d48; }
            .bg-blue-100 { background-color: #dbeafe; }
            .text-blue-600 { color: #2563eb; }
            .bg-indigo-100 { background-color: #e0e7ff; }
            .text-indigo-600 { color: #4f46e5; }
            .text-slate-400 { color: #94a3b8; }
            .text-slate-500 { color: #64748b; }
            .text-muted { color: #64748b; }
            .empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4rem 0; text-align: center; }
            .py-12 { padding-top: 3rem; padding-bottom: 3rem; }
            .mx-auto { margin-left: auto; margin-right: auto; }
            .mt-4 { margin-top: 1rem; }
            .text-center { text-align: center; }
        `}</style>
      </div>
    </DashboardLayout>
  );
}
