import { useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import { apiFetch } from '../../api';
import { formatMoney } from '../../utils/price';

export const METHODS = [
    ['bank', 'Bank transfer', 'bi-bank'],
    ['jazzcash', 'JazzCash', 'bi-phone'],
    ['easypaisa', 'EasyPaisa', 'bi-phone']
];
const day = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
// show only the end of an account number
export const mask = (d) => {
    const v = d?.accountNumber || d?.mobile || '';
    return v ? `•••• ${v.slice(-4)}` : '';
};

// Balance (on hold / available / requested), the payout request form, and the open request
export default function PayoutPanel({ stats, program, payoutDetails, openRequest, onChange }) {
    const c = stats.commission;
    const saved = payoutDetails || {};
    const [open, setOpen] = useState(false);
    const [f, setF] = useState({ method: saved.method || 'bank', accountTitle: saved.accountTitle || '', bankName: saved.bankName || '', accountNumber: saved.accountNumber || '', mobile: saved.mobile || '' });
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const set = (k) => (e) => {
        setF({ ...f, [k]: e.target.value });
        if (errors[k]) setErrors({ ...errors, [k]: undefined });
    };
    const canRequest = !openRequest && c.available > 0 && c.available >= program.minPayout;

    const submit = async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const { ok, data } = await apiFetch('/partners/me/payouts', { method: 'POST', body: f });
        setBusy(false);
        if (!ok) {
            setErrors(data.fields || {});
            toast.error(data.message || 'Could not request the payout');
            return;
        }
        toast.success(data.message);
        setOpen(false);
        onChange();
    };
    const cancel = async () => {
        const { ok, data } = await apiFetch(`/partners/me/payouts/${openRequest._id}/cancel`, { method: 'POST' });
        if (ok) toast.success(data.message);
        else toast.error(data.message || 'Could not cancel');
        onChange();
    };

    const input = (k, label, props = {}) => (
        <label className="pp-pay-field">
            <span>{label}</span>
            <input value={f[k]} onChange={set(k)} aria-invalid={!!errors[k]} {...props} />
            {errors[k] && <em role="alert">{errors[k]}</em>}
        </label>
    );

    return (
        <div className="pp-panel pp-balance" data-testid="payout-panel">
            <h2>Your balance</h2>
            <div className="pp-bal-grid">
                <div><span>Available to withdraw</span><b data-testid="bal-available">{formatMoney(c.available)}</b></div>
                <div><span>On hold</span><b>{formatMoney(c.onHold)}</b><small>{c.nextRelease ? `Next release ${day(c.nextRelease)}` : `${program.holdDays} days after delivery`}</small></div>
                <div><span>Requested</span><b>{formatMoney(c.requested)}</b></div>
            </div>

            {openRequest ? (
                <div className="pp-req" data-testid="open-request">
                    <div>
                        <b>Payout of {formatMoney(openRequest.amount)} requested</b>
                        <small>{openRequest.method} {mask(openRequest.details)} · {day(openRequest.requestedAt)}. We&apos;ll send it and email you the reference.</small>
                    </div>
                    <button type="button" className="fh-btn fh-btn-ghost" onClick={cancel}>Cancel request</button>
                </div>
            ) : !open ? (
                <>
                    <button type="button" className="fh-btn fh-btn-red pp-req-btn" disabled={!canRequest} onClick={() => setOpen(true)}>
                        <i className="bi bi-cash-stack" /> Request payout
                    </button>
                    <p className="pp-fine" style={{ marginTop: 8 }}>
                        {canRequest
                            ? `You can withdraw ${formatMoney(c.available)} now.`
                            : c.available > 0
                              ? `You can request once ${formatMoney(program.minPayout)} is available (${formatMoney(program.minPayout - c.available)} to go).`
                              : `Commission becomes available ${program.holdDays} days after the order is delivered, then you can request it here.`}
                    </p>
                </>
            ) : (
                <form className="pp-pay-form" onSubmit={submit} noValidate data-testid="payout-form">
                    <label className="pp-pay-field">
                        <span>Pay me through</span>
                        <select value={f.method} onChange={set('method')} aria-label="Payout method">
                            {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        {errors.method && <em role="alert">{errors.method}</em>}
                    </label>
                    {input('accountTitle', 'Account holder name', { autoComplete: 'name', placeholder: 'As shown on the account' })}
                    {f.method === 'bank' ? (
                        <>
                            {input('bankName', 'Bank name', { placeholder: 'e.g. Meezan Bank' })}
                            {input('accountNumber', 'Account number or IBAN', { placeholder: 'PK36 MEZN 0001 2345 6789 0123', autoComplete: 'off' })}
                        </>
                    ) : (
                        input('mobile', `${f.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'} mobile number`, { placeholder: '03001234567', inputMode: 'tel', autoComplete: 'tel' })
                    )}
                    <p className="pp-fine">We&apos;ll send {formatMoney(c.available)} to this account and save it for next time.</p>
                    <div className="pp-actions" style={{ justifyContent: 'flex-start' }}>
                        <button type="submit" className="fh-btn fh-btn-red" disabled={busy}>{busy ? 'Sending…' : `Request ${formatMoney(c.available)}`}</button>
                        <button type="button" className="fh-btn fh-btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
                    </div>
                </form>
            )}
        </div>
    );
}

PayoutPanel.propTypes = { stats: PropTypes.object.isRequired, program: PropTypes.object.isRequired, payoutDetails: PropTypes.object, openRequest: PropTypes.object, onChange: PropTypes.func.isRequired };
