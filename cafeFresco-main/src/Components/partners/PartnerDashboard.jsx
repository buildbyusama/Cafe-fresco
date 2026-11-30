import '../CSS/pages.css';
import './partners.css';
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiFetch } from '../../api';
import { formatMoney } from '../../utils/price';
import PayoutPanel, { mask } from './PayoutPanel';

// what a commission row shows: pending → on hold (until date) → available → requested → paid, or void
const STAGE = {
    pending: ['Pending', 'Paid, waiting for delivery'],
    hold: ['On hold', 'Delivered; becomes available after the hold'],
    available: ['Available', 'You can request this now'],
    requested: ['Requested', 'In your payout request'],
    paid: ['Paid', 'Included in a payout'],
    void: ['Void', 'Cancelled or refunded']
};
const PAYOUT_STATUS = { requested: 'Requested', paid: 'Paid', rejected: 'Not paid' };
const day = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

async function copy(text, what) {
    try {
        await navigator.clipboard.writeText(text);
        toast.success(`${what} copied`);
    } catch {
        toast.error('Could not copy. Select it and copy manually.');
    }
}

// Partner's own dashboard: link, code, share buttons, clicks → signups → orders → sales → commission, payouts
export default function PartnerDashboard() {
    const [data, setData] = useState(null);
    const [error, setError] = useState('');

    const load = () => apiFetch('/partners/me').then(({ ok, data: d }) => (ok ? setData(d) : setError(d.message || 'Could not load your dashboard')));
    useEffect(() => {
        load();
    }, []);

    if (error) return <main className="fh"><section className="fh-wrap pp-dash"><div className="pp-note">{error}</div></section></main>;
    if (!data) return <main className="fh"><section className="fh-wrap pp-dash"><div className="pp-status"><span className="spinner-border spinner-border-sm" /> Loading your dashboard…</div></section></main>;
    if (!data.partner || !['approved', 'suspended'].includes(data.partner.status)) return <Navigate to="/partners" replace />;

    const { partner, link, rate, stats, commissions, payouts, program, payoutDetails, openRequest } = data;
    const text = encodeURIComponent(`I love the food at Cafe Fresco! Sign up with my link or code ${partner.code}${program.customerDiscount > 0 ? ` and get ${program.customerDiscount}% off ${program.customerDiscountScope === 'window' ? 'your orders' : 'your first order'}` : ''}:`);
    const url = encodeURIComponent(link);
    const share = [
        ['WhatsApp', 'bi-whatsapp', `https://wa.me/?text=${text}%20${url}`],
        ['Facebook', 'bi-facebook', `https://www.facebook.com/sharer/sharer.php?u=${url}`],
        ['X', 'bi-twitter', `https://twitter.com/intent/tweet?text=${text}&url=${url}`],
        ['Telegram', 'bi-telegram', `https://t.me/share/url?url=${url}&text=${text}`]
    ];

    return (
        <main className="fh">
            <section className="fh-wrap pp-dash">
                <nav className="fm-crumbs" aria-label="Breadcrumb">
                    <Link to="/">Home</Link> <i className="bi bi-chevron-right" style={{ fontSize: '0.65rem' }} /> <Link to="/partners">Partner Program</Link> <i className="bi bi-chevron-right" style={{ fontSize: '0.65rem' }} /> <span style={{ color: 'var(--cf-ink)', fontWeight: 600 }}>Dashboard</span>
                </nav>
                <div className="pp-dash-head">
                    <div>
                        <div className="fh-eyebrow">Partner dashboard</div>
                        <h1 className="fp-title" style={{ margin: 0 }}>Hi, {partner.name.split(' ')[0]}</h1>
                        <p className="fp-lead" style={{ margin: '6px 0 0' }}>You earn <b>{rate}%</b> on delivered orders from customers you refer.{program.customerDiscount > 0 && <> They get <b>{program.customerDiscount}% off</b> {program.customerDiscountScope === 'window' ? `every order for ${program.windowDays} days` : 'their first order'}.</>}</p>
                    </div>
                </div>

                {partner.status === 'suspended' && (
                    <div className="pp-note pp-note-red" role="alert">
                        Your partner account is paused, so your link and code aren&apos;t earning right now.{partner.rejectionReason ? ` Reason: ${partner.rejectionReason}.` : ''} Already approved commission will still be paid. <Link to="/contact">Contact us</Link>
                    </div>
                )}

                <div className="pp-share">
                    <div className="pp-share-box">
                        <span>Your referral link</span>
                        <div className="pp-copy">
                            <input readOnly value={link} aria-label="Your referral link" onFocus={(e) => e.target.select()} data-testid="ref-link" />
                            <button type="button" className="fh-btn fh-btn-red" onClick={() => copy(link, 'Link')}><i className="bi bi-copy" /> Copy</button>
                        </div>
                    </div>
                    <div className="pp-share-box">
                        <span>Your promo code</span>
                        <div className="pp-copy">
                            <input readOnly value={partner.code} aria-label="Your promo code" className="pp-code" onFocus={(e) => e.target.select()} data-testid="ref-code" />
                            <button type="button" className="fh-btn fh-btn-ghost" onClick={() => copy(partner.code, 'Code')}><i className="bi bi-copy" /> Copy</button>
                        </div>
                    </div>
                    <div className="pp-share-btns">
                        <span>Share on</span>
                        {share.map(([name, icon, href]) => (
                            <a key={name} href={href} target="_blank" rel="noopener noreferrer" aria-label={`Share on ${name}`}><i className={`bi ${icon}`} /></a>
                        ))}
                    </div>
                </div>

                <div className="pp-stats">
                    {[
                        ['bi-cursor', 'Link clicks', stats.clicks, 'Unique visitors per day'],
                        ['bi-person-plus', 'Signups', stats.signups, stats.clicks ? `${stats.conversion}% of clicks` : 'Customers who joined with you'],
                        ['bi-bag-check', 'Orders', stats.orders, 'Paid orders from your customers'],
                        ['bi-graph-up-arrow', 'Sales generated', formatMoney(stats.sales), 'What your customers paid'],
                        ['bi-cash-coin', 'Earned', formatMoney(stats.commission.earned), `${formatMoney(stats.commission.pending)} pending delivery`],
                        ['bi-wallet2', 'Paid to you', formatMoney(stats.commission.paid), stats.commission.available ? `${formatMoney(stats.commission.available)} ready to withdraw` : stats.commission.onHold ? `${formatMoney(stats.commission.onHold)} on hold` : 'No balance waiting']
                    ].map(([icon, label, value, hint]) => (
                        <div className="pp-stat" key={label}>
                            <i className={`bi ${icon}`} />
                            <span>{label}</span>
                            <b>{value}</b>
                            <small>{hint}</small>
                        </div>
                    ))}
                </div>

                <div className="pp-panels">
                    <div className="pp-panel">
                        <h2>Referred orders</h2>
                        {!commissions.length ? (
                            <p className="pp-empty">No referred orders yet. Share your link to get started.</p>
                        ) : (
                            <div className="pp-table-wrap">
                                <table className="pp-table">
                                    <thead><tr><th>Order</th><th>Date</th><th>Order total</th><th>Commission</th><th>Status</th></tr></thead>
                                    <tbody>
                                        {commissions.map((c) => (
                                            <tr key={c._id}>
                                                <td>{c.order}</td>
                                                <td>{day(c.createdAt)}</td>
                                                <td>{formatMoney(c.orderTotal)}</td>
                                                <td><b>{formatMoney(c.amount)}</b> <small>({c.rate}%)</small></td>
                                                <td><span className={`pp-pill st-${c.stage}`} title={c.voidReason || STAGE[c.stage][1]}>{STAGE[c.stage][0]}{c.stage === 'hold' && c.availableAt ? ` until ${new Date(c.availableAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}</span></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                    <div className="pp-side">
                    <PayoutPanel stats={stats} program={program} payoutDetails={payoutDetails} openRequest={openRequest} onChange={load} />
                    <div className="pp-panel">
                        <h2>Payment history</h2>
                        {!payouts.filter((p) => p.status !== 'requested').length ? (
                            <p className="pp-empty">No payments yet.</p>
                        ) : (
                            <ul className="pp-payouts" data-testid="payout-history">
                                {payouts.filter((p) => p.status !== 'requested').map((p) => (
                                    <li key={p._id}>
                                        <div>
                                            <b>{formatMoney(p.amount)} <span className={`pp-pill st-${p.status === 'paid' ? 'paid' : 'void'}`}>{PAYOUT_STATUS[p.status]}</span></b>
                                            <small>{p.method}{mask(p.details) ? ` ${mask(p.details)}` : ''}{p.reference ? ` · Ref ${p.reference}` : ''}</small>
                                            {p.status === 'rejected' && <small style={{ color: 'var(--cf-red-dark)' }}>{p.rejectReason || 'Not paid'}. The amount is back in your balance.</small>}
                                        </div>
                                        <span>{day(p.paidAt || p.createdAt)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <p className="pp-fine">Customers count as yours for {program.cookieDays} days after clicking your link; their orders earn for {program.windowDays} days after they sign up. <Link to="/partners">Full rules</Link></p>
                    </div>
                    </div>
                </div>
            </section>
        </main>
    );
}
