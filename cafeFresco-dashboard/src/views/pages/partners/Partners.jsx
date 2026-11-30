import { useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSearchParams } from 'react-router-dom';
import PropTypes from 'prop-types';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer, FormControlLabel, IconButton, InputAdornment, Link, MenuItem, Paper, Skeleton, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { IconUsers, IconUserCheck, IconCash, IconWallet, IconX, IconBrandInstagram, IconBrandTiktok, IconBrandYoutube, IconBrandFacebook, IconBrandX, IconBrandSnapchat, IconWorld, IconSearch, IconCopy } from '@tabler/icons-react';
import { MainContext } from '../../context/index.jsx';
import { homeFor } from '../../../config/permissions';
import { apiFetch } from '../../../api/client';
import { formatMoney } from '../../../utils/format';
import { useNotify } from '../../../contexts/NotifyContext';
import PageToolbar from 'ui-component/PageToolbar';
import EmptyState from 'ui-component/EmptyState';
import ListFooter from 'ui-component/ListFooter';
import StatusPill from 'ui-component/StatusPill';
import IconTile from '../../dashboard/Default/IconTile';

const PLATFORM_ICON = { instagram: IconBrandInstagram, tiktok: IconBrandTiktok, youtube: IconBrandYoutube, facebook: IconBrandFacebook, x: IconBrandX, snapchat: IconBrandSnapchat, other: IconWorld };
const PARTNER_TONE = { pending: 'warning', approved: 'success', rejected: 'neutral', suspended: 'danger' };
const COMMISSION_TONE = { pending: 'warning', approved: 'success', paid: 'success', void: 'neutral' };
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const compact = (n) => Intl.NumberFormat(undefined, { notation: 'compact' }).format(n || 0);

function Kpi({ icon: Icon, label, value, hint, bg, color }) {
    return (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: '14px', display: 'flex', gap: 1.5, alignItems: 'center' }}>
            <IconTile bg={bg} color={color} size={44}><Icon size={22} /></IconTile>
            <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: '0.75rem', color: '#6B6B6B' }}>{label}</Typography>
                <Typography sx={{ fontSize: '1.35rem', fontWeight: 800, lineHeight: 1.2 }}>{value}</Typography>
                {hint && <Typography sx={{ fontSize: '0.7rem', color: '#8A877F' }}>{hint}</Typography>}
            </Box>
        </Paper>
    );
}
Kpi.propTypes = { icon: PropTypes.elementType, label: PropTypes.node, value: PropTypes.node, hint: PropTypes.node, bg: PropTypes.string, color: PropTypes.string };

// Partner program admin: applications, partners, commissions, payouts, settings (admin only)
export default function Partners() {
    const { adminRole } = useContext(MainContext);
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const [tab, setTab] = useState(params.get('tab') === 'requests' ? 'requests' : 'partners');
    const [overview, setOverview] = useState(null);
    const [status, setStatus] = useState('pending');
    const [q, setQ] = useState('');
    const [partners, setPartners] = useState(null);
    const [openId, setOpenId] = useState(params.get('id') || null);
    const [error, setError] = useState('');
    const [reload, setReload] = useState(0);
    const refresh = () => setReload((n) => n + 1);

    useEffect(() => {
        apiFetch('/partners/admin/overview').then(setOverview).catch((e) => setError(e.message));
    }, [reload]);

    useEffect(() => {
        setPartners(null);
        const t = setTimeout(() => {
            const s = new URLSearchParams();
            if (status !== 'all') s.set('status', status);
            if (q.trim()) s.set('q', q.trim());
            apiFetch(`/partners/admin/partners?${s}`).then(setPartners).catch((e) => setError(e.message));
        }, q ? 300 : 0);
        return () => clearTimeout(t);
    }, [status, q, reload]);

    // a "new application" notification links here with ?id=
    const urlId = params.get('id');
    useEffect(() => {
        if (urlId) setOpenId(urlId);
    }, [urlId]);
    // a "payout requested" notification links here with ?tab=requests
    const urlTab = params.get('tab');
    useEffect(() => {
        if (urlTab === 'requests') setTab('requests');
    }, [urlTab]);
    const closeDrawer = () => {
        setOpenId(null);
        if (params.get('id')) {
            params.delete('id');
            setParams(params, { replace: true });
        }
    };

    const counts = overview?.partners || {};

    return (
        <Box>
            <PageToolbar onBack={() => navigate(homeFor(adminRole))} summary={overview ? `${counts.approved} active partner${counts.approved === 1 ? '' : 's'} · ${counts.pending} waiting for review` : 'Loading…'} />
            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
                {!overview ? (
                    Array.from({ length: 4 }, (_, i) => <Skeleton key={i} variant="rounded" height={86} />)
                ) : (
                    <>
                        <Kpi icon={IconUsers} label="Applications to review" value={counts.pending} hint={`${counts.approved} approved · ${counts.suspended} suspended`} bg="#FFF4D6" color="#8A5A00" />
                        <Kpi icon={IconUserCheck} label="Referred sales" value={formatMoney(overview.sales)} hint={`${overview.orders} paid order${overview.orders === 1 ? '' : 's'}`} bg="#E7F0FD" color="#1E5BB8" />
                        <Kpi icon={IconCash} label="Payout requests" value={overview.requests.count} hint={overview.requests.count ? `${formatMoney(overview.requests.amount)} to send` : 'Nothing to send'} bg="#E8F6EE" color="#1E7A45" />
                        <Kpi icon={IconWallet} label="Paid to partners" value={formatMoney(overview.commission.paid)} hint={`${formatMoney(overview.commission.approved)} earned, not paid yet`} bg="#F3EEFF" color="#6B3FD4" />
                    </>
                )}
            </Box>

            <Paper variant="outlined" sx={{ borderRadius: '14px' }}>
                <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ px: 1, borderBottom: '1px solid #F0EFEB' }}>
                    <Tab value="partners" label="Partners" />
                    <Tab value="requests" label={overview?.requests.count ? `Payout requests (${overview.requests.count})` : 'Payout requests'} />
                    <Tab value="commissions" label="Commissions" />
                    <Tab value="payouts" label="Payouts" />
                    <Tab value="settings" label="Settings & rules" />
                </Tabs>
                <Box sx={{ p: 2 }}>
                    {tab === 'partners' && (
                        <>
                            <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
                                {['pending', 'approved', 'suspended', 'rejected', 'all'].map((s) => (
                                    <Chip key={s} label={`${s[0].toUpperCase()}${s.slice(1)}${s !== 'all' && counts[s] != null ? ` (${counts[s]})` : ''}`} onClick={() => setStatus(s)} color={status === s ? 'primary' : 'default'} variant={status === s ? 'filled' : 'outlined'} />
                                ))}
                                <TextField size="small" placeholder="Search name, email or code" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ml: { md: 'auto !important' }, minWidth: 240 }} InputProps={{ startAdornment: <InputAdornment position="start"><IconSearch size={16} /></InputAdornment> }} />
                            </Stack>
                            {!partners ? (
                                <Skeleton variant="rounded" height={180} />
                            ) : !partners.length ? (
                                <EmptyState title={status === 'pending' ? 'No applications waiting' : 'No partners here'} hint={status === 'pending' ? 'New applications from the shop appear here.' : 'Try another filter.'} />
                            ) : (
                                <Box sx={{ overflowX: 'auto' }}>
                                    <Table size="small">
                                        <TableHead>
                                            <TableRow>
                                                <TableCell>Partner</TableCell>
                                                <TableCell>Platforms</TableCell>
                                                <TableCell align="right">Followers</TableCell>
                                                <TableCell>Code</TableCell>
                                                <TableCell align="right">Signups</TableCell>
                                                <TableCell align="right">Sales</TableCell>
                                                <TableCell align="right">Owed</TableCell>
                                                <TableCell>Status</TableCell>
                                                <TableCell>Applied</TableCell>
                                            </TableRow>
                                        </TableHead>
                                        <TableBody>
                                            {partners.map((p) => (
                                                <TableRow key={p._id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(p._id)} data-testid="partner-row">
                                                    <TableCell>
                                                        <Typography sx={{ fontWeight: 600, fontSize: '0.875rem' }}>{p.name}</Typography>
                                                        <Typography sx={{ fontSize: '0.75rem', color: '#6B6B6B' }}>{p.email}</Typography>
                                                    </TableCell>
                                                    <TableCell>
                                                        <Stack direction="row" spacing={0.5}>{p.socials.map((s, i) => { const I = PLATFORM_ICON[s.platform] || IconWorld; return <I key={i} size={18} />; })}</Stack>
                                                    </TableCell>
                                                    <TableCell align="right">{compact(p.followers)}</TableCell>
                                                    <TableCell sx={{ fontWeight: 700, letterSpacing: 0.5 }}>{p.code || '—'}</TableCell>
                                                    <TableCell align="right">{p.signups}</TableCell>
                                                    <TableCell align="right">{formatMoney(p.sales)}</TableCell>
                                                    <TableCell align="right" sx={{ fontWeight: p.due ? 700 : 400 }}>{formatMoney(p.due)}</TableCell>
                                                    <TableCell><StatusPill tone={PARTNER_TONE[p.status]} label={p.status} /></TableCell>
                                                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(p.createdAt)}</TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </Box>
                            )}
                        </>
                    )}
                    {tab === 'requests' && <PayoutRequests onChange={refresh} reload={reload} />}
                    {tab === 'commissions' && <Commissions onChange={refresh} />}
                    {tab === 'payouts' && <Payouts reload={reload} />}
                    {tab === 'settings' && overview && <ProgramSettings program={overview.program} onSaved={refresh} />}
                </Box>
            </Paper>

            <PartnerDrawer id={openId} onClose={closeDrawer} onChange={refresh} minPayout={overview?.program?.minPayout ?? 0} />
        </Box>
    );
}

function PartnerDrawer({ id, onClose, onChange, minPayout }) {
    const notify = useNotify();
    const [d, setD] = useState(null);
    const [busy, setBusy] = useState(false);
    const [ask, setAsk] = useState(null); // 'reject' | 'suspend' | 'payout'
    const [reason, setReason] = useState('');
    const [pay, setPay] = useState({ method: 'Bank transfer', reference: '', note: '' });
    const [rate, setRate] = useState('');

    const load = () => apiFetch(`/partners/admin/partners/${id}`).then((x) => { setD(x); setRate(x.partner.commissionRate ?? ''); }).catch((e) => setD({ error: e.message }));
    useEffect(() => {
        setD(null);
        if (id) load();
    }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

    const act = async (path, body, okMsg) => {
        setBusy(true);
        try {
            const r = await apiFetch(path, { method: path.endsWith('/payout') ? 'POST' : body?.commissionRate !== undefined ? 'PATCH' : 'POST', body });
            notify.success(r.message || okMsg);
            setAsk(null);
            setReason('');
            await load();
            onChange();
        } catch (e) {
            notify.error(e.message);
        }
        setBusy(false);
    };

    const p = d?.partner;
    const due = d?.stats?.commission.available || 0; // past the hold, not in a request
    return (
        <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 480 }, p: 2.5 } }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography sx={{ fontWeight: 800, fontSize: '1.1rem' }}>{p?.name || 'Partner'}</Typography>
                <IconButton onClick={onClose} aria-label="Close"><IconX size={20} /></IconButton>
            </Stack>
            {!d ? (
                <Skeleton variant="rounded" height={300} />
            ) : d.error ? (
                <Alert severity="error">{d.error}</Alert>
            ) : (
                <Stack spacing={2}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                        <StatusPill tone={PARTNER_TONE[p.status]} label={p.status} />
                        <Typography sx={{ fontSize: '0.8rem', color: '#6B6B6B' }}>{p.email} · applied {day(p.createdAt)}</Typography>
                    </Stack>
                    {p.rejectionReason && <Alert severity={p.status === 'suspended' ? 'error' : 'info'} sx={{ py: 0 }}>Reason: {p.rejectionReason}</Alert>}

                    <Box>
                        <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.75 }}>Social profiles</Typography>
                        {p.socials.map((s, i) => {
                            const I = PLATFORM_ICON[s.platform] || IconWorld;
                            return (
                                <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ py: 0.5 }}>
                                    <I size={18} />
                                    <Link href={s.url} target="_blank" rel="noopener noreferrer" sx={{ fontSize: '0.85rem', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.url}</Link>
                                    <Typography sx={{ fontSize: '0.8rem', fontWeight: 700 }}>{compact(s.followers)}</Typography>
                                </Stack>
                            );
                        })}
                        {p.about && <Typography sx={{ fontSize: '0.85rem', color: '#55534E', mt: 1, whiteSpace: 'pre-wrap' }}>{p.about}</Typography>}
                    </Box>

                    {p.status === 'pending' && (
                        <Stack direction="row" spacing={1}>
                            <Button variant="contained" disabled={busy} onClick={() => act(`/partners/admin/partners/${id}/approve`, {}, 'Approved')}>Approve</Button>
                            <Button variant="outlined" color="error" disabled={busy} onClick={() => setAsk('reject')}>Reject</Button>
                        </Stack>
                    )}

                    {p.code && (
                        <>
                            <Divider />
                            <Box>
                                <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.5 }}>Code &amp; link</Typography>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    <Typography sx={{ fontWeight: 800, letterSpacing: 1, color: '#C62828' }}>{p.code}</Typography>
                                    <Typography sx={{ fontSize: '0.8rem', color: '#6B6B6B', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.link}</Typography>
                                    <IconButton size="small" aria-label="Copy link" onClick={() => navigator.clipboard.writeText(d.link).then(() => notify.success('Link copied'))}><IconCopy size={16} /></IconButton>
                                </Stack>
                            </Box>
                            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
                                {[['Clicks', d.stats.clicks], ['Signups', d.stats.signups], ['Orders', d.stats.orders], ['Sales', formatMoney(d.stats.sales)], ['Owed', formatMoney(due)], ['Paid', formatMoney(d.stats.commission.paid)]].map(([l, v]) => (
                                    <Box key={l} sx={{ p: 1.25, bgcolor: '#FAF9F6', borderRadius: '10px' }}>
                                        <Typography sx={{ fontSize: '0.7rem', color: '#6B6B6B' }}>{l}</Typography>
                                        <Typography sx={{ fontWeight: 800 }}>{v}</Typography>
                                    </Box>
                                ))}
                            </Box>
                            <Stack direction="row" spacing={1} alignItems="flex-start">
                                <TextField size="small" label="Commission rate" type="number" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={`Default ${d.rate}%`} helperText={rate === '' ? `Using program default (${d.rate}%)` : 'Applies to orders paid from now on'} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }} inputProps={{ min: 0, max: 50, step: 0.5 }} sx={{ flex: 1 }} />
                                <Button variant="outlined" disabled={busy || String(rate) === String(p.commissionRate ?? '')} onClick={() => act(`/partners/admin/partners/${id}`, { commissionRate: rate === '' ? null : Number(rate) }, 'Rate saved')} sx={{ mt: 0.25 }}>Save</Button>
                            </Stack>
                            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                                <Button variant="contained" color="success" disabled={busy || due <= 0 || due < minPayout} onClick={() => setAsk('payout')}>Record payout {due > 0 ? formatMoney(due) : ''}</Button>
                                {p.status === 'approved' && <Button variant="outlined" color="error" disabled={busy} onClick={() => setAsk('suspend')}>Suspend</Button>}
                                {p.status === 'suspended' && <Button variant="outlined" disabled={busy} onClick={() => act(`/partners/admin/partners/${id}/approve`, {}, 'Reactivated')}>Reactivate</Button>}
                            </Stack>
                            <Typography sx={{ fontSize: '0.75rem', color: '#8A877F' }}>{formatMoney(d.stats.commission.available)} available · {formatMoney(d.stats.commission.onHold)} on hold · {formatMoney(d.stats.commission.requested)} requested{due > 0 && due < minPayout ? ` · below the minimum payout (${formatMoney(minPayout)})` : ''}</Typography>
                            {p.payoutDetails && (
                                <Box sx={{ p: 1.25, bgcolor: '#FAF9F6', borderRadius: '10px' }}>
                                    <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.25 }}>Pay to</Typography>
                                    <AccountDetails method={METHOD_LABEL[p.payoutDetails.method]} details={p.payoutDetails} />
                                </Box>
                            )}
                            {d.payouts.some((x) => x.status === 'requested') && <Alert severity="info" sx={{ py: 0 }}>A payout request is waiting. Pay it from the Payout requests tab.</Alert>}
                            {d.payouts.length > 0 && (
                                <Box>
                                    <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.5 }}>Payout history</Typography>
                                    {d.payouts.map((x) => (
                                        <Stack key={x._id} direction="row" justifyContent="space-between" sx={{ py: 0.5, borderBottom: '1px solid #F0EFEB', fontSize: '0.82rem' }}>
                                            <span><b>{formatMoney(x.amount)}</b> · {x.commissions.length} order{x.commissions.length === 1 ? '' : 's'}{x.method ? ` · ${x.method}` : ''}{x.reference ? ` · ${x.reference}` : ''}{x.status === 'requested' ? ' · requested' : ''}</span>
                                            <span style={{ color: '#6B6B6B' }}>{day(x.paidAt || x.requestedAt)}</span>
                                        </Stack>
                                    ))}
                                </Box>
                            )}
                        </>
                    )}
                    {p.status === 'rejected' && <Button variant="outlined" disabled={busy} onClick={() => act(`/partners/admin/partners/${id}/approve`, {}, 'Approved')}>Approve anyway</Button>}
                </Stack>
            )}

            <Dialog open={ask === 'reject' || ask === 'suspend'} onClose={() => setAsk(null)} fullWidth maxWidth="xs">
                <DialogTitle>{ask === 'reject' ? 'Reject application' : 'Suspend partner'}</DialogTitle>
                <DialogContent>
                    <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B', mb: 1.5 }}>
                        {ask === 'reject' ? 'The applicant sees this reason and can apply again later.' : 'Their link and code stop earning. Approved commission is still paid.'}
                    </Typography>
                    <TextField autoFocus fullWidth multiline minRows={2} label="Reason (shown to the partner)" value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 300 }} />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setAsk(null)}>Cancel</Button>
                    <Button color="error" variant="contained" disabled={busy} onClick={() => act(`/partners/admin/partners/${id}/${ask}`, { reason }, 'Saved')}>{ask === 'reject' ? 'Reject' : 'Suspend'}</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={ask === 'payout'} onClose={() => setAsk(null)} fullWidth maxWidth="xs">
                <DialogTitle>Record payout of {formatMoney(due)}</DialogTitle>
                <DialogContent>
                    <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B', mb: 1.5 }}>Usually partners request payouts themselves. Use this to pay their available balance directly: send the money first, then record it here.</Typography>
                    {p?.payoutDetails && <Box sx={{ mb: 1.5 }}><AccountDetails method={METHOD_LABEL[p.payoutDetails.method]} details={p.payoutDetails} /></Box>}
                    <Stack spacing={1.5}>
                        <TextField select label="Method" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                            {['Bank transfer', 'JazzCash', 'EasyPaisa', 'Cash', 'Other'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
                        </TextField>
                        <TextField label="Transaction reference" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} inputProps={{ maxLength: 120 }} />
                        <TextField label="Note (optional)" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} inputProps={{ maxLength: 300 }} />
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setAsk(null)}>Cancel</Button>
                    <Button color="success" variant="contained" disabled={busy} onClick={() => act(`/partners/admin/partners/${id}/payout`, pay, 'Payout recorded')}>Mark as paid</Button>
                </DialogActions>
            </Dialog>
        </Drawer>
    );
}
PartnerDrawer.propTypes = { id: PropTypes.string, onClose: PropTypes.func, onChange: PropTypes.func, minPayout: PropTypes.number };

function Commissions({ onChange }) {
    const notify = useNotify();
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [list, setList] = useState(null);
    const [voiding, setVoiding] = useState(null);
    const [reason, setReason] = useState('');
    const [n, setN] = useState(0);

    useEffect(() => {
        setList(null);
        apiFetch(`/partners/admin/commissions?page=${page}${status ? `&status=${status}` : ''}`).then(setList).catch((e) => notify.error(e.message));
    }, [status, page, n]);

    const doVoid = async () => {
        try {
            await apiFetch(`/partners/admin/commissions/${voiding._id}/void`, { method: 'POST', body: { reason } });
            notify.success('Commission voided');
            setVoiding(null);
            setReason('');
            setN((x) => x + 1);
            onChange();
        } catch (e) {
            notify.error(e.message);
        }
    };

    return (
        <>
            <TextField select size="small" label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} sx={{ minWidth: 160, mb: 2 }}>
                <MenuItem value="">All</MenuItem>
                <MenuItem value="pending">Pending (paid, not delivered)</MenuItem>
                <MenuItem value="approved">Approved (owed)</MenuItem>
                <MenuItem value="paid">Paid</MenuItem>
                <MenuItem value="void">Void</MenuItem>
            </TextField>
            {!list ? (
                <Skeleton variant="rounded" height={180} />
            ) : !list.commissions.length ? (
                <EmptyState title="No commissions" hint="Commissions appear when referred customers pay for orders." />
            ) : (
                <>
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    <TableCell>Partner</TableCell>
                                    <TableCell>Order</TableCell>
                                    <TableCell>Customer</TableCell>
                                    <TableCell align="right">Order total</TableCell>
                                    <TableCell align="right">Commission</TableCell>
                                    <TableCell>Status</TableCell>
                                    <TableCell>Date</TableCell>
                                    <TableCell />
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {list.commissions.map((c) => (
                                    <TableRow key={c._id}>
                                        <TableCell>{c.partner?.name} <Typography component="span" sx={{ fontSize: '0.72rem', color: '#6B6B6B' }}>{c.partner?.code}</Typography></TableCell>
                                        <TableCell>#{String(c.order?._id || c.order).slice(-6).toUpperCase()}</TableCell>
                                        <TableCell>{c.customer?.name || '—'}</TableCell>
                                        <TableCell align="right">{formatMoney(c.orderTotal)}</TableCell>
                                        <TableCell align="right"><b>{formatMoney(c.amount)}</b> <Typography component="span" sx={{ fontSize: '0.72rem', color: '#6B6B6B' }}>{c.rate}%</Typography></TableCell>
                                        <TableCell><span title={c.voidReason}><StatusPill tone={COMMISSION_TONE[c.status]} label={c.status} /></span></TableCell>
                                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(c.createdAt)}</TableCell>
                                        <TableCell align="right">{['pending', 'approved'].includes(c.status) && <Button size="small" color="error" onClick={() => setVoiding(c)}>Void</Button>}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Box>
                    <ListFooter page={list.page} totalPages={list.totalPages} total={list.total} perPage={15} onChange={setPage} />
                </>
            )}
            <Dialog open={!!voiding} onClose={() => setVoiding(null)} fullWidth maxWidth="xs">
                <DialogTitle>Void commission</DialogTitle>
                <DialogContent>
                    <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B', mb: 1.5 }}>Use this for refunds made outside the system or fraudulent orders. The partner sees it as void.</Typography>
                    <TextField autoFocus fullWidth label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 200 }} />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setVoiding(null)}>Cancel</Button>
                    <Button color="error" variant="contained" onClick={doVoid}>Void</Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
Commissions.propTypes = { onChange: PropTypes.func };

function Payouts({ reload }) {
    const notify = useNotify();
    const [rows, setRows] = useState(null);
    useEffect(() => {
        apiFetch('/partners/admin/payouts').then(setRows).catch((e) => notify.error(e.message));
    }, [reload]);
    if (!rows) return <Skeleton variant="rounded" height={160} />;
    if (!rows.length) return <EmptyState title="No payouts yet" hint="Record a payout from a partner's details once they have approved commission." />;
    return (
        <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
                <TableHead>
                    <TableRow>
                        <TableCell>Date</TableCell>
                        <TableCell>Partner</TableCell>
                        <TableCell align="right">Amount</TableCell>
                        <TableCell align="right">Orders</TableCell>
                        <TableCell>Method</TableCell>
                        <TableCell>Reference</TableCell>
                        <TableCell>Note</TableCell>
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map((x) => (
                        <TableRow key={x._id}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(x.paidAt)}</TableCell>
                            <TableCell>{x.partner?.name} <Typography component="span" sx={{ fontSize: '0.72rem', color: '#6B6B6B' }}>{x.partner?.code}</Typography></TableCell>
                            <TableCell align="right"><b>{formatMoney(x.amount)}</b></TableCell>
                            <TableCell align="right">{x.commissions.length}</TableCell>
                            <TableCell>{x.method || '—'}</TableCell>
                            <TableCell>{x.reference || '—'}</TableCell>
                            <TableCell>{x.note || '—'}</TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </Box>
    );
}
Payouts.propTypes = { reload: PropTypes.number };

function ProgramSettings({ program, onSaved }) {
    const notify = useNotify();
    const [f, setF] = useState(program);
    const [saving, setSaving] = useState(false);
    const [errors, setErrors] = useState({});
    const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
    const save = async () => {
        setSaving(true);
        setErrors({});
        try {
            const r = await apiFetch('/partners/admin/program', { method: 'PUT', body: { enabled: f.enabled, commissionRate: Number(f.commissionRate), cookieDays: Number(f.cookieDays), windowDays: Number(f.windowDays), minPayout: Number(f.minPayout), holdDays: Number(f.holdDays), customerDiscount: Number(f.customerDiscount), customerDiscountScope: f.customerDiscountScope } });
            notify.success(r.message);
            onSaved();
        } catch (e) {
            setErrors(e.data?.fields || {});
            notify.error(e.message);
        }
        setSaving(false);
    };
    const num = (k, label, unit, help) => (
        <TextField label={label} type="number" value={f[k]} onChange={set(k)} error={!!errors[k]} helperText={errors[k] || help} InputProps={{ endAdornment: <InputAdornment position="end">{unit}</InputAdornment> }} />
    );
    return (
        <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <Stack spacing={2}>
                <FormControlLabel control={<Switch checked={!!f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />} label="Accept new applications" />
                {num('commissionRate', 'Default commission', '%', 'Partners earn this share of what referred customers pay. A partner can have their own rate.')}
                {num('cookieDays', 'Link attribution window', 'days', 'A signup counts for a partner if it comes this many days after clicking their link.')}
                {num('windowDays', 'Commission window', 'days', 'Orders placed this many days after signup earn commission.')}
                {num('minPayout', 'Minimum payout', '', 'Available balance a partner needs before they can request a payout.')}
                {num('holdDays', 'Hold before payout', 'days', 'Commission becomes available this many days after the order is delivered (refund window).')}
                {num('customerDiscount', 'Discount for referred customers', '%', 'Applied automatically at checkout to customers who signed up with a partner. 0 turns it off.')}
                <TextField select label="Customer discount applies to" value={f.customerDiscountScope || 'first'} onChange={set('customerDiscountScope')} helperText="Every order within the commission window costs more; first order is the usual choice.">
                    <MenuItem value="first">Their first order only</MenuItem>
                    <MenuItem value="window">Every order within the commission window</MenuItem>
                </TextField>
                <Box><Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</Button></Box>
            </Stack>
            <Box sx={{ p: 2, bgcolor: '#FAF9F6', borderRadius: '12px', fontSize: '0.85rem', lineHeight: 1.6 }}>
                <Typography sx={{ fontWeight: 700, mb: 1 }}>Eligibility, refund &amp; cancellation rules</Typography>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                    <li><b>Who counts:</b> new customers who sign up with the partner&apos;s code, or within {f.cookieDays} days of clicking their link. Existing accounts never count. A partner can&apos;t refer their own account or email.</li>
                    <li><b>Which orders:</b> paid orders placed within {f.windowDays} days of the customer signing up. Commission = rate × what the customer paid after discounts. The rate is fixed when the order is paid.</li>
                    <li><b>Customer discount:</b> {Number(f.customerDiscount) > 0 ? <>referred customers get {f.customerDiscount}% off {f.customerDiscountScope === 'window' ? `every order for ${f.windowDays} days` : 'their first order'}, automatically. It doesn&apos;t stack with discount codes: the bigger one applies, and a code that isn&apos;t used stays available. A cancelled first order gives the discount back. Commission is on the price after the discount.</> : 'off.'}</li>
                    <li><b>Pending → approved → available:</b> pending once paid, approved when the order is delivered (Completed), and available to withdraw {f.holdDays} days later, so refunds can still be handled.</li>
                    <li><b>Payout requests:</b> the partner requests their available balance (at least {formatMoney(Number(f.minPayout) || 0)}) and gives bank or JazzCash / EasyPaisa details. Send the money, then mark the request paid with the transfer reference, or reject it with a reason (the balance goes back to the partner). One open request per partner; they can cancel it.</li>
                    <li><b>Cancellations &amp; refunds:</b> a cancelled order voids its commission automatically, including orders cancelled after payment (refunded). For refunds made outside the system, void the commission by hand.</li>
                    <li><b>Paid is final:</b> once a commission is in a payout it can&apos;t be voided; settle any later refund with the partner directly.</li>
                    <li><b>Suspension:</b> a suspended partner&apos;s link and code stop counting and new orders earn nothing. Approved commission is still payable.</li>
                </ul>
            </Box>
        </Box>
    );
}
ProgramSettings.propTypes = { program: PropTypes.object, onSaved: PropTypes.func };

const METHOD_LABEL = { bank: 'Bank transfer', jazzcash: 'JazzCash', easypaisa: 'EasyPaisa' };

function AccountDetails({ method, details = {} }) {
    const rows = [
        ['Method', method],
        ['Account holder', details.accountTitle],
        ['Bank', details.bankName],
        ['Account / IBAN', details.accountNumber],
        ['Mobile account', details.mobile]
    ].filter(([, v]) => v);
    return (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25, fontSize: '0.82rem' }}>
            {rows.map(([k, v]) => (
                <Box key={k} sx={{ display: 'contents' }}>
                    <Box sx={{ color: '#6B6B6B' }}>{k}</Box>
                    <Box sx={{ fontWeight: 600, wordBreak: 'break-all', fontFamily: /Account|Mobile/.test(k) ? 'monospace' : 'inherit' }}>{v}</Box>
                </Box>
            ))}
        </Box>
    );
}
AccountDetails.propTypes = { method: PropTypes.string, details: PropTypes.object };

// Partners' payout requests with where to send the money; pay (with the transfer reference) or reject
function PayoutRequests({ onChange, reload }) {
    const notify = useNotify();
    const [status, setStatus] = useState('requested');
    const [rows, setRows] = useState(null);
    const [act, setAct] = useState(null); // { kind: 'pay' | 'reject', row }
    const [form, setForm] = useState({ reference: '', note: '', reason: '' });
    const [busy, setBusy] = useState(false);
    const [n, setN] = useState(0);

    useEffect(() => {
        setRows(null);
        apiFetch(`/partners/admin/payout-requests?status=${status}`).then(setRows).catch((e) => notify.error(e.message));
    }, [status, n, reload]); // eslint-disable-line react-hooks/exhaustive-deps

    const submit = async () => {
        setBusy(true);
        try {
            const r = await apiFetch(`/partners/admin/payout-requests/${act.row._id}/${act.kind}`, { method: 'POST', body: act.kind === 'pay' ? { reference: form.reference, note: form.note } : { reason: form.reason } });
            notify.success(r.message);
            setAct(null);
            setForm({ reference: '', note: '', reason: '' });
            setN((x) => x + 1);
            onChange();
        } catch (e) {
            notify.error(e.message);
        }
        setBusy(false);
    };

    return (
        <>
            <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
                {[['requested', 'Waiting'], ['paid', 'Paid'], ['rejected', 'Rejected']].map(([v, l]) => (
                    <Chip key={v} label={l} onClick={() => setStatus(v)} color={status === v ? 'primary' : 'default'} variant={status === v ? 'filled' : 'outlined'} />
                ))}
            </Stack>
            {!rows ? (
                <Skeleton variant="rounded" height={160} />
            ) : !rows.length ? (
                <EmptyState title={status === 'requested' ? 'No payout requests waiting' : 'Nothing here'} hint={status === 'requested' ? 'When a partner asks to be paid, the request and their account details appear here.' : 'Try another filter.'} />
            ) : (
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
                    {rows.map((r) => (
                        <Paper key={r._id} variant="outlined" sx={{ p: 2, borderRadius: '12px' }} data-testid="payout-request">
                            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1, gap: 1 }}>
                                <Box>
                                    <Typography sx={{ fontWeight: 700 }}>{r.partner?.name} <Typography component="span" sx={{ fontSize: '0.75rem', color: '#6B6B6B' }}>{r.partner?.code}</Typography></Typography>
                                    <Typography sx={{ fontSize: '0.75rem', color: '#6B6B6B' }}>{r.partner?.email} · requested {day(r.requestedAt)}</Typography>
                                </Box>
                                <Typography sx={{ fontWeight: 800, fontSize: '1.2rem' }}>{formatMoney(r.amount)}</Typography>
                            </Stack>
                            <AccountDetails method={r.method} details={r.details} />
                            <Typography sx={{ fontSize: '0.75rem', color: '#8A877F', mt: 1 }}>{r.count} commission{r.count === 1 ? '' : 's'}{r.reference ? ` · paid ${day(r.paidAt)}, ref ${r.reference}` : ''}{r.rejectReason ? ` · ${r.rejectReason}` : ''}</Typography>
                            {r.status === 'requested' && (
                                <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                                    <Button variant="contained" color="success" onClick={() => setAct({ kind: 'pay', row: r })}>Mark as paid</Button>
                                    <Button variant="outlined" color="error" onClick={() => setAct({ kind: 'reject', row: r })}>Reject</Button>
                                    <IconButton size="small" aria-label="Copy account number" onClick={() => navigator.clipboard.writeText(r.details?.accountNumber || r.details?.mobile || '').then(() => notify.success('Account number copied'))}><IconCopy size={16} /></IconButton>
                                </Stack>
                            )}
                        </Paper>
                    ))}
                </Box>
            )}
            <Dialog open={!!act} onClose={() => setAct(null)} fullWidth maxWidth="xs">
                <DialogTitle>{act?.kind === 'pay' ? `Mark ${formatMoney(act?.row.amount)} as paid` : 'Reject payout request'}</DialogTitle>
                <DialogContent>
                    {act?.kind === 'pay' ? (
                        <Stack spacing={1.5}>
                            <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B' }}>Send {formatMoney(act?.row.amount)} to the account below first, then enter the transaction reference. The partner sees it on their dashboard and gets an email.</Typography>
                            <AccountDetails method={act?.row.method} details={act?.row.details} />
                            <TextField autoFocus label="Transfer reference / transaction ID" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} inputProps={{ maxLength: 120 }} />
                            <TextField label="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} inputProps={{ maxLength: 300 }} />
                        </Stack>
                    ) : (
                        <Stack spacing={1.5}>
                            <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B' }}>The amount goes back to the partner&apos;s available balance and they see your reason (e.g. the account name doesn&apos;t match).</Typography>
                            <TextField autoFocus multiline minRows={2} label="Reason (shown to the partner)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} inputProps={{ maxLength: 300 }} />
                        </Stack>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setAct(null)}>Cancel</Button>
                    <Button variant="contained" color={act?.kind === 'pay' ? 'success' : 'error'} disabled={busy || (act?.kind === 'pay' && form.reference.trim().length < 3)} onClick={submit}>{act?.kind === 'pay' ? 'Mark as paid' : 'Reject'}</Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
PayoutRequests.propTypes = { onChange: PropTypes.func, reload: PropTypes.number };
