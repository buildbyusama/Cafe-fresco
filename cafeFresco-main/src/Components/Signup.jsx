import { useEffect, useState, useContext } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import productContext from '../Context/ProductContext';
import { safeNext } from '../utils/safeNext';
import AuthLayout, { AuthField, PasswordRules } from './auth/AuthLayout';
import { savedReferral } from '../hooks/useReferralCapture';
import { apiFetch } from '../api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORDER = ['name', 'email', 'password', 'confirm'];

// Same rules as the server (backend utils/validation.js)
const validate = (f) => {
    const errors = {};
    const name = f.name.trim();
    if (name.length < 2 || name.length > 60) errors.name = 'Name must be 2–60 characters';
    if (!EMAIL_RE.test(f.email.trim())) errors.email = 'Enter a valid email address';
    if (f.password.length < 8) errors.password = 'Password must be at least 8 characters';
    else if (!/[A-Za-z]/.test(f.password) || !/[0-9]/.test(f.password)) errors.password = 'Password must contain at least one letter and one number';
    if (f.confirm !== f.password) errors.confirm = 'Passwords do not match';
    return errors;
};

const SignUp = () => {
    const BASE_URL = import.meta.env.VITE_BASE_URL;
    const { playSound, refreshSession, authStatus } = useContext(productContext);
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const next = safeNext(searchParams.get('next'));
    const [formData, setFormData] = useState({ name: '', email: '', password: '', confirm: '', ref: savedReferral() });
    const [refState, setRefState] = useState(''); // '' | 'valid' | 'invalid'
    const [refOff, setRefOff] = useState(null); // the program's customer discount, for the hint

    // partner program: a code saved from a partner's link counts only within the program's window
    useEffect(() => {
        apiFetch('/partners/program').then(({ ok, data }) => {
            if (!ok) return;
            setRefOff(data.customerDiscount > 0 ? `${data.customerDiscount}% off ${data.customerDiscountScope === 'window' ? 'your orders' : 'your first order'}` : null);
            setFormData((f) => (f.ref && !savedReferral(data.cookieDays) ? { ...f, ref: '' } : f));
        });
    }, []);
    useEffect(() => {
        const code = formData.ref.trim();
        if (!code) return setRefState('');
        const t = setTimeout(() => apiFetch(`/partners/check/${encodeURIComponent(code)}`).then(({ ok, data }) => setRefState(ok && data.valid ? 'valid' : 'invalid')), 400);
        return () => clearTimeout(t);
    }, [formData.ref]);
    const [errors, setErrors] = useState({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    // email code step: null until the server has sent a code
    const [verify, setVerify] = useState(null); // { email }
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState('');
    const [resendIn, setResendIn] = useState(0);
    useEffect(() => {
        if (resendIn <= 0) return undefined;
        const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
        return () => clearTimeout(t);
    }, [resendIn]);

    const finish = async (data) => {
        await refreshSession();
        toast.success(data.message || 'Welcome!');
        playSound();
        navigate(next, { replace: true });
    };

    useEffect(() => {
        if (authStatus === 'authenticated') navigate(next, { replace: true });
    }, [authStatus]); // eslint-disable-line react-hooks/exhaustive-deps

    const setField = (name) => (e) => {
        setFormData({ ...formData, [name]: e.target.value });
        if (errors[name]) setErrors({ ...errors, [name]: undefined });
        if (formError) setFormError('');
    };

    const handleRegister = async () => {
        if (submitting) return;
        const found = validate(formData);
        setErrors(found);
        const first = ORDER.find((k) => found[k]);
        if (first) {
            document.getElementById(`signup-${first}`)?.focus();
            return;
        }

        setSubmitting(true);
        try {
            const res = await fetch(`${BASE_URL}/user/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: formData.name.trim(), email: formData.email.trim(), password: formData.password, ref: formData.ref.trim() || undefined }),
                credentials: 'include'
            });
            const data = await res.json().catch(() => ({}));

            if (res.status === 403 && data.vpnBlocked) {
                setFormError(data.message || 'Please turn off your VPN and try again.');
                playSound();
                return;
            }
            if (!res.ok) {
                if (data.fields) setErrors(data.fields);
                else setFormError(data.message || 'Sign up failed');
                toast.error(data.message || 'Sign up failed');
                playSound();
                return;
            }

            if (res.status === 202 && data.pending) {
                // the account is created after the emailed code is entered
                setVerify({ email: data.email });
                setCode('');
                setCodeError('');
                setResendIn(data.resendIn || 60);
                toast.success(data.message);
                return;
            }
            await finish(data);
        } catch (error) {
            console.error('Signup error:', error.message);
            setFormError('Could not reach the server. Check your connection and try again.');
            playSound();
        } finally {
            setSubmitting(false);
        }
    };

    const handleVerify = async (e) => {
        e.preventDefault();
        if (submitting) return;
        const clean = code.replace(/\D/g, '');
        if (clean.length !== 6) {
            setCodeError('Enter the 6-digit code from the email');
            return;
        }
        setSubmitting(true);
        const { ok, status, data } = await apiFetch('/user/register/verify', { method: 'POST', body: { email: verify.email, code: clean } });
        setSubmitting(false);
        if (ok) return finish(data);
        playSound();
        if (data.restart) {
            setVerify(null);
            setFormError(data.message);
            return;
        }
        setCodeError(data.message || 'Could not verify the code');
        if (status === 409) toast.error(data.message);
    };

    const handleResend = async () => {
        if (resendIn > 0) return;
        const { ok, data } = await apiFetch('/user/register/resend', { method: 'POST', body: { email: verify.email } });
        if (data.resendIn) setResendIn(data.resendIn);
        if (ok) {
            setCode('');
            setCodeError('');
            toast.success(data.message);
        } else if (data.restart) {
            setVerify(null);
            setFormError(data.message);
        } else {
            toast.error(data.message || 'Could not send a new code');
        }
    };

    const qs = next !== '/' ? `?next=${encodeURIComponent(next)}` : '';

    if (verify) {
        return (
            <AuthLayout
                title={<>Check your <span style={{ color: 'var(--cf-red)' }}>email</span></>}
                subtitle={<>We sent a 6-digit code to <b>{verify.email}</b>. Enter it to finish creating your account.</>}
                perks={['The code expires in 10 minutes', "Can't find it? Check spam or promotions", 'You can ask for a new code']}
                footer={<>Wrong email? <button type="button" className="fa-linkbtn" onClick={() => { setVerify(null); setTimeout(() => document.getElementById('signup-email')?.focus(), 0); }}>Change it</button></>}
            >
                <form noValidate onSubmit={handleVerify} className="fa-fields" data-testid="otp-form">
                    <AuthField
                        id="signup-code"
                        label="Verification code"
                        icon="bi-shield-lock"
                        autoComplete="one-time-code"
                        placeholder="123456"
                        value={code}
                        onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); if (codeError) setCodeError(''); }}
                        error={codeError}
                        autoFocus
                    />
                    <button type="submit" className="fh-btn fh-btn-red fa-submit" disabled={submitting || code.length !== 6}>
                        {submitting ? <><span className="spinner-border spinner-border-sm" aria-hidden="true" /> Checking…</> : <>Verify and create account <i className="bi bi-arrow-right" /></>}
                    </button>
                    <button type="button" className="fa-linkbtn" onClick={handleResend} disabled={resendIn > 0} data-testid="otp-resend">
                        {resendIn > 0 ? `Send a new code in ${resendIn}s` : 'Send a new code'}
                    </button>
                </form>
            </AuthLayout>
        );
    }

    return (
        <AuthLayout
            title={<>Create your <span style={{ color: 'var(--cf-red)' }}>account</span></>}
            subtitle="It takes less than a minute — then your favourites are one tap away."
            perks={['Save dishes to your wishlist', 'Track every order live', 'Faster checkout next time']}
            footer={<>Already have an account? <Link to={`/login${qs}`}>Sign in</Link></>}
        >
            <form noValidate onSubmit={(e) => { e.preventDefault(); handleRegister(); }} className="fa-fields">
                <AuthField id="signup-name" label="Full name" icon="bi-person" autoComplete="name" placeholder="Your name" value={formData.name} onChange={setField('name')} error={errors.name} autoFocus />
                <AuthField id="signup-email" label="Email address" icon="bi-envelope" type="email" autoComplete="email" placeholder="you@example.com" value={formData.email} onChange={setField('email')} error={errors.email} />
                <div>
                    <AuthField id="signup-password" label="Password" icon="bi-lock" type="password" autoComplete="new-password" placeholder="Create a password" value={formData.password} onChange={setField('password')} error={errors.password} />
                    <PasswordRules value={formData.password} />
                </div>
                <AuthField
                    id="signup-confirm"
                    label="Confirm password"
                    icon="bi-shield-check"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Repeat your password"
                    value={formData.confirm}
                    onChange={setField('confirm')}
                    error={errors.confirm}
                    hint={formData.confirm && formData.confirm === formData.password ? '✓ Passwords match' : undefined}
                />
                <AuthField
                    id="signup-ref"
                    label="Referral code (optional)"
                    icon="bi-megaphone"
                    autoComplete="off"
                    placeholder="e.g. AYESHA27"
                    value={formData.ref}
                    onChange={setField('ref')}
                    hint={refState === 'valid' ? `✓ Code applied${refOff ? `: ${refOff}` : ''}` : refState === 'invalid' ? "We don't recognise this code. You can still sign up." : undefined}
                />
                {formError && <div className="fa-error" role="alert"><i className="bi bi-exclamation-circle" /> {formError}</div>}
                <button type="submit" className="fh-btn fh-btn-red fa-submit" disabled={submitting}>
                    {submitting ? (
                        <>
                            <span className="spinner-border spinner-border-sm" aria-hidden="true" /> Sending code…
                        </>
                    ) : (
                        <>
                            Register <i className="bi bi-arrow-right" />
                        </>
                    )}
                </button>
            </form>
        </AuthLayout>
    );
};

export default SignUp;
