import '../CSS/pages.css';
import './partners.css';
import { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import productContext from '../../Context/ProductContext';
import { apiFetch } from '../../api';
import { formatMoney } from '../../utils/price';

export const PLATFORMS = [
    ['instagram', 'Instagram', 'bi-instagram'],
    ['tiktok', 'TikTok', 'bi-tiktok'],
    ['youtube', 'YouTube', 'bi-youtube'],
    ['facebook', 'Facebook', 'bi-facebook'],
    ['x', 'X (Twitter)', 'bi-twitter'],
    ['snapchat', 'Snapchat', 'bi-snapchat'],
    ['other', 'Other', 'bi-globe']
];
const emptySocial = () => ({ platform: 'instagram', url: '', followers: '' });

// "Join Partner Program": what it is, the rules, and the application (or its status)
export default function PartnerProgram() {
    const { authStatus, user } = useContext(productContext);
    const [program, setProgram] = useState(null);
    const [me, setMe] = useState(undefined); // undefined = loading, null = no application
    const [form, setForm] = useState({ name: '', email: '', about: '', socials: [emptySocial()] });
    const [errors, setErrors] = useState({});
    const [sending, setSending] = useState(false);

    useEffect(() => {
        apiFetch('/partners/program').then(({ ok, data }) => ok && setProgram(data));
    }, []);

    useEffect(() => {
        if (authStatus !== 'authenticated') {
            if (authStatus === 'anonymous') setMe(null);
            return;
        }
        apiFetch('/partners/me').then(({ ok, data }) => setMe(ok ? data.partner : null));
        setForm((f) => ({ ...f, name: f.name || user?.name || '', email: f.email || user?.email || '' }));
    }, [authStatus]); // eslint-disable-line react-hooks/exhaustive-deps

    const set = (k) => (e) => {
        setForm({ ...form, [k]: e.target.value });
        if (errors[k]) setErrors({ ...errors, [k]: undefined });
    };
    const setSocial = (i, k) => (e) => {
        const socials = form.socials.map((s, j) => (j === i ? { ...s, [k]: e.target.value } : s));
        setForm({ ...form, socials });
        if (errors[`socials.${i}.${k}`] || errors.socials) setErrors({ ...errors, [`socials.${i}.${k}`]: undefined, socials: undefined });
    };

    const submit = async (e) => {
        e.preventDefault();
        if (sending) return;
        setSending(true);
        const { ok, data } = await apiFetch('/partners/apply', {
            method: 'POST',
            body: { ...form, socials: form.socials.filter((s) => s.url.trim()).map((s) => ({ ...s, followers: Number(String(s.followers).replace(/[^\d]/g, '')) || 0 })) }
        });
        setSending(false);
        if (!ok) {
            setErrors(data.fields || {});
            toast.error(data.message || 'Could not send your application');
            return;
        }
        toast.success(data.message);
        setMe(data.partner);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const rate = program?.commissionRate ?? 10;
    const off = program?.customerDiscount ?? 0;
    const offWhen = program?.customerDiscountScope === 'window' ? `every order in their first ${program?.windowDays ?? 60} days` : 'their first order';
    const field = (id, label, icon, input, opts = {}) => (
        <div className={`fc-field${opts.full ? ' full' : ''}`}>
            <label htmlFor={id}>
                {label} {opts.required && <em>*</em>}
            </label>
            <div className="fc-input">
                <i className={`bi ${icon}`} />
                {input}
            </div>
            {errors[opts.err || id] && <div className="fc-err" role="alert">{errors[opts.err || id]}</div>}
        </div>
    );

    return (
        <main className="fh">
            <section className="fh-wrap fp-hero">
                <nav className="fm-crumbs" aria-label="Breadcrumb">
                    <Link to="/">Home</Link> <i className="bi bi-chevron-right" style={{ fontSize: '0.65rem' }} /> <span style={{ color: 'var(--cf-ink)', fontWeight: 600 }}>Partner Program</span>
                </nav>
                <div className="fh-center" style={{ paddingTop: 20 }}>
                    <div className="fh-eyebrow">For creators &amp; influencers</div>
                    <h1 className="fp-title" style={{ marginBottom: 10 }}>
                        Share the food you love, <em>earn {rate}%</em>
                    </h1>
                    <p className="fp-lead" style={{ margin: '0 auto' }}>
                        Join the Cafe Fresco Partner Program. Get your own link and code, share it with your followers, and earn commission on every delivered order they place.
                        {off > 0 && <> Your followers get <b>{off}% off {offWhen}</b>.</>}
                    </p>
                </div>

                <div className="pp-steps">
                    {[
                        ['bi-pencil-square', 'Apply', 'Tell us about your social channels. We review every application.'],
                        ['bi-link-45deg', 'Share', off > 0 ? `Post your personal link and code. Followers who sign up with it get ${off}% off ${offWhen}.` : 'Get a personal link and code to post on Instagram, TikTok, YouTube and more.'],
                        ['bi-cash-coin', 'Earn', `Earn ${rate}% of what your referred customers pay, paid out by our team.`]
                    ].map(([icon, title, text], i) => (
                        <div className="pp-step" key={title}>
                            <span className="pp-step-n">{i + 1}</span>
                            <i className={`bi ${icon}`} />
                            <h3>{title}</h3>
                            <p>{text}</p>
                        </div>
                    ))}
                </div>

                <div className="fc-grid">
                    <aside className="pp-rules">
                        <h2>How commission works</h2>
                        <ul>
                            <li><i className="bi bi-person-plus" /> <span>A customer counts as yours when they <b>sign up within {program?.cookieDays ?? 30} days</b> of clicking your link, or enter your code when signing up. Existing customers can also enter your code in the cart before their first order.</span></li>
                            <li><i className="bi bi-bag-check" /> <span>You earn <b>{rate}% of what they pay</b> (after discounts) on orders placed in their <b>first {program?.windowDays ?? 60} days</b>.</span></li>
                            {off > 0 && <li><i className="bi bi-stars" /> <span>Your customers get <b>{off}% off {offWhen}</b>, applied automatically. If they also have a discount code, they get whichever is bigger.</span></li>}
                            <li><i className="bi bi-hourglass-split" /> <span>Commission is <b>pending</b> once an order is paid and <b>approved</b> when it&apos;s delivered.</span></li>
                            <li><i className="bi bi-x-octagon" /> <span>Cancelled or refunded orders don&apos;t earn commission.</span></li>
                            <li><i className="bi bi-wallet2" /> <span>Commission becomes available <b>as soon as the order is delivered</b>. Once you have <b>{formatMoney(program?.minPayout ?? 10)}</b> available, request a payout to your bank, JazzCash or EasyPaisa account. We send it and show the reference on your dashboard.</span></li>
                            <li><i className="bi bi-shield-check" /> <span>You can&apos;t refer your own account. Spam or misleading promotion can get an account suspended.</span></li>
                        </ul>
                    </aside>

                    <div className="fc-form" id="apply">
                        {me === undefined ? (
                            <div className="pp-status"><span className="spinner-border spinner-border-sm" /> Loading…</div>
                        ) : authStatus !== 'authenticated' ? (
                            <div className="pp-status">
                                <i className="bi bi-person-circle" />
                                <h2>Sign in to apply</h2>
                                <p>Your partner dashboard lives in your Cafe Fresco account.</p>
                                <div className="pp-actions">
                                    <Link to="/login?next=/partners" className="fh-btn fh-btn-red">Sign in</Link>
                                    <Link to="/signup?next=/partners" className="fh-btn fh-btn-ghost">Create account</Link>
                                </div>
                            </div>
                        ) : me && me.status !== 'rejected' ? (
                            <div className="pp-status" data-testid="partner-status">
                                {me.status === 'pending' && (<><i className="bi bi-hourglass-split" style={{ color: 'var(--cf-orange)' }} /><h2>Application received</h2><p>Thanks, {me.name.split(' ')[0]}! We&apos;re reviewing your application and will email <b>{me.email}</b> when it&apos;s decided.</p></>)}
                                {me.status === 'approved' && (<><i className="bi bi-patch-check-fill" style={{ color: '#2E9A57' }} /><h2>You&apos;re a partner</h2><p>Your code is <b>{me.code}</b>.</p><Link to="/partner/dashboard" className="fh-btn fh-btn-red">Open my partner dashboard</Link></>)}
                                {me.status === 'suspended' && (<><i className="bi bi-pause-circle" style={{ color: 'var(--cf-red)' }} /><h2>Partner account paused</h2><p>Your link and code aren&apos;t earning right now.{me.rejectionReason ? ` Reason: ${me.rejectionReason}` : ''} Please <Link to="/contact">contact us</Link>.</p><Link to="/partner/dashboard" className="fh-btn fh-btn-ghost">See my history</Link></>)}
                            </div>
                        ) : program && !program.enabled ? (
                            <div className="pp-status"><i className="bi bi-door-closed" /><h2>Applications are closed</h2><p>We&apos;re not taking new partners right now. Please check back soon.</p></div>
                        ) : (
                            <form onSubmit={submit} noValidate>
                                <h2>Apply to become a partner</h2>
                                {me?.status === 'rejected' && (
                                    <div className="pp-note" role="status">
                                        Your last application wasn&apos;t approved{me.rejectionReason ? `: ${me.rejectionReason}` : '.'} You&apos;re welcome to apply again.
                                    </div>
                                )}
                                <p className="fc-form-sub">Fields marked <em style={{ color: 'var(--cf-red)', fontStyle: 'normal' }}>*</em> are required.</p>
                                <div className="fc-fields">
                                    {field('pp-name', 'Full name', 'bi-person', <input id="pp-name" value={form.name} onChange={set('name')} autoComplete="name" aria-invalid={!!errors.name} />, { required: true, err: 'name' })}
                                    {field('pp-email', 'Email', 'bi-envelope', <input id="pp-email" type="email" value={form.email} onChange={set('email')} autoComplete="email" aria-invalid={!!errors.email} />, { required: true, err: 'email' })}
                                </div>

                                <div className="pp-socials">
                                    <div className="pp-socials-head">
                                        <b>Social media profiles <em>*</em></b>
                                        <span>Add each platform you post on.</span>
                                    </div>
                                    {form.socials.map((s, i) => (
                                        <div className="pp-social-row" key={i} data-testid="social-row">
                                            <select aria-label="Platform" value={s.platform} onChange={setSocial(i, 'platform')}>
                                                {PLATFORMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                            </select>
                                            <div>
                                                <input aria-label="Profile link" placeholder="https://instagram.com/yourname" value={s.url} onChange={setSocial(i, 'url')} aria-invalid={!!errors[`socials.${i}.url`]} inputMode="url" />
                                                {errors[`socials.${i}.url`] && <div className="fc-err">{errors[`socials.${i}.url`]}</div>}
                                            </div>
                                            <input aria-label="Followers or subscribers" placeholder="Followers" value={s.followers} onChange={setSocial(i, 'followers')} inputMode="numeric" />
                                            <button type="button" className="pp-icon-btn" aria-label="Remove profile" onClick={() => setForm({ ...form, socials: form.socials.length > 1 ? form.socials.filter((_, j) => j !== i) : [emptySocial()] })}>
                                                <i className="bi bi-x-lg" />
                                            </button>
                                        </div>
                                    ))}
                                    {errors.socials && <div className="fc-err" role="alert">{errors.socials}</div>}
                                    {form.socials.length < 6 && (
                                        <button type="button" className="pp-add" onClick={() => setForm({ ...form, socials: [...form.socials, emptySocial()] })}>
                                            <i className="bi bi-plus-lg" /> Add another platform
                                        </button>
                                    )}
                                </div>

                                <div className="fc-field full" style={{ marginTop: 14 }}>
                                    <label htmlFor="pp-about">About you and your audience</label>
                                    <div className="fc-input">
                                        <i className="bi bi-chat-text" />
                                        <textarea id="pp-about" rows="3" maxLength={500} value={form.about} onChange={set('about')} placeholder="e.g. Lahore food vlogger, mostly reels and reviews" />
                                    </div>
                                    {errors.about ? <div className="fc-err">{errors.about}</div> : <span className="fc-count">{form.about.length}/500</span>}
                                </div>

                                <button type="submit" className="fh-btn fh-btn-red" style={{ marginTop: 16, width: '100%', justifyContent: 'center' }} disabled={sending}>
                                    {sending ? 'Sending…' : <>Send application <i className="bi bi-arrow-right" /></>}
                                </button>
                            </form>
                        )}
                    </div>
                </div>
            </section>
        </main>
    );
}
