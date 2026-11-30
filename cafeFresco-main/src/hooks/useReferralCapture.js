import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { apiFetch } from '../api';

const KEY = 'cf_ref';
const DAY = 24 * 60 * 60 * 1000;

// The partner code saved from a referral link, if the visit was within `days` (the program's attribution window)
export function savedReferral(days = 30) {
    try {
        const r = JSON.parse(localStorage.getItem(KEY) || 'null');
        return r?.code && Date.now() - r.at < days * DAY ? r.code : '';
    } catch {
        return '';
    }
}

// A visit to any page with ?ref=CODE: remember the code (latest link wins) and count the click once per visit
export default function useReferralCapture() {
    const { search } = useLocation();
    useEffect(() => {
        const code = new URLSearchParams(search).get('ref');
        if (!code || !/^[A-Za-z0-9]{3,20}$/.test(code)) return;
        const upper = code.toUpperCase();
        try {
            if (sessionStorage.getItem(`${KEY}_clicked`) === upper) return;
            sessionStorage.setItem(`${KEY}_clicked`, upper);
        } catch {
            /* storage blocked: still count the click */
        }
        apiFetch('/partners/click', { method: 'POST', body: { code: upper } }).then(({ ok, data }) => {
            if (!ok || !data.valid) return;
            try {
                localStorage.setItem(KEY, JSON.stringify({ code: upper, at: Date.now() }));
            } catch {
                /* private mode: the code can still be typed at signup */
            }
        });
    }, [search]);
}
