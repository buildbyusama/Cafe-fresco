import { useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSearchParams } from 'react-router-dom';
import Chart from 'react-apexcharts';
import { Alert, Avatar, Box, Button, Chip, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { IconMessageReport, IconMoodSmile, IconMoodSad, IconStar, IconBellRinging, IconBulb, IconRefresh, IconTrendingUp, IconTrendingDown } from '@tabler/icons-react';
import { MainContext } from '../../context/index.jsx';
import { homeFor } from '../../../config/permissions';
import { apiFetch } from '../../../api/client';
import { imageUrl } from '../../../utils/format';
import PageToolbar from 'ui-component/PageToolbar';
import EmptyState from 'ui-component/EmptyState';
import ListFooter from 'ui-component/ListFooter';
import StatusPill from 'ui-component/StatusPill';
import IconTile from '../../dashboard/Default/IconTile';

const TOPIC_COLOR = { food_quality: '#E3A100', taste: '#E5484D', delivery: '#1E5BB8', price: '#6B3FD4', staff: '#2E9A57', hygiene: '#B42318' };
const SENTIMENT_TONE = { positive: 'success', neutral: 'neutral', negative: 'danger' };
const day = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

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

function Change({ value, unit = '', invert = false }) {
    if (value == null || value === 0) return <Typography component="span" sx={{ fontSize: '0.75rem', color: '#8A877F' }}>no change</Typography>;
    const good = invert ? value < 0 : value > 0;
    const Icon = value > 0 ? IconTrendingUp : IconTrendingDown;
    return (
        <Typography component="span" sx={{ fontSize: '0.75rem', fontWeight: 700, color: good ? '#1E7A45' : '#B42318', display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
            <Icon size={14} /> {value > 0 ? '+' : ''}{value}{unit}
        </Typography>
    );
}

const Card = ({ title, action, children, sx }) => (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: '14px', ...sx }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1, gap: 1, flexWrap: 'wrap' }}>
            <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
            {action}
        </Stack>
        {children}
    </Paper>
);

// Customer sentiment & feedback: what customers think, what they complain about, which dishes, weekly report
export default function CustomerFeedback() {
    const { adminRole } = useContext(MainContext);
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    const [range, setRange] = useState('30d');
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [week, setWeek] = useState(1);
    const [report, setReport] = useState(null);
    const [filters, setFilters] = useState({ sentiment: '', topic: '', product: params.get('product') || '' });
    const [page, setPage] = useState(1);
    const [list, setList] = useState(null);
    const [analyzing, setAnalyzing] = useState(false);
    const [reload, setReload] = useState(0);

    // a complaint alert opened from the bell links here with ?product=<id>, also while this page is already open
    const urlProduct = params.get('product') || '';
    useEffect(() => {
        setFilters((f) => (f.product === urlProduct ? f : { ...f, product: urlProduct }));
        setPage(1);
    }, [urlProduct]);

    useEffect(() => {
        setData(null);
        apiFetch(`/feedback/admin/summary?range=${range}`).then(setData).catch((e) => setError(e.message));
    }, [range, reload]);

    useEffect(() => {
        setReport(null);
        apiFetch(`/feedback/admin/report?week=${week}`).then(setReport).catch((e) => setError(e.message));
    }, [week, reload]);

    useEffect(() => {
        setList(null);
        const q = new URLSearchParams({ page: String(page), range });
        for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
        apiFetch(`/feedback/admin/reviews?${q}`).then(setList).catch((e) => setError(e.message));
    }, [page, filters, range, reload]);

    const setFilter = (k, v) => {
        setPage(1);
        setFilters((f) => ({ ...f, [k]: v }));
        if (k === 'product') {
            if (v) params.set('product', v);
            else params.delete('product');
            setParams(params, { replace: true });
        }
    };

    // older reviews (before this feature) are analysed in batches until none are left
    const analyzePending = async () => {
        setAnalyzing(true);
        setError('');
        try {
            let left = 1;
            for (let i = 0; i < 20 && left > 0; i++) left = (await apiFetch('/feedback/admin/analyze-pending', { method: 'POST' })).remaining;
            setReload((n) => n + 1);
        } catch (e) {
            setError(e.message);
        }
        setAnalyzing(false);
    };

    const labels = data?.topicLabels || {};
    const topics = data ? Object.keys(data.complaintsByTopic) : [];
    const productTitle = filters.product && (data?.mostComplained.find((d) => String(d.productId) === filters.product)?.title || list?.reviews[0]?.product?.title);
    const spiking = data?.mostComplained.filter((d) => d.spike?.spiking) || [];

    return (
        <Box>
            <PageToolbar onBack={() => navigate(homeFor(adminRole))} summary={data ? `${data.reviews} review${data.reviews === 1 ? '' : 's'} in the last ${range.replace('d', ' days')}` : 'Loading…'}>
                <ToggleButtonGroup size="small" exclusive value={range} onChange={(_, v) => v && (setRange(v), setPage(1))} aria-label="Date range">
                    <ToggleButton value="7d">7 days</ToggleButton>
                    <ToggleButton value="30d">30 days</ToggleButton>
                    <ToggleButton value="90d">90 days</ToggleButton>
                </ToggleButtonGroup>
            </PageToolbar>

            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

            {data?.pending > 0 && (
                <Alert severity="info" sx={{ mb: 2 }} action={<Button size="small" onClick={analyzePending} disabled={analyzing}>{analyzing ? 'Analysing…' : 'Analyse now'}</Button>}>
                    {data.pending} older review{data.pending === 1 ? ' has' : 's have'} not been analysed yet.
                </Alert>
            )}

            {spiking.map((d) => (
                <Alert key={d.productId} severity="warning" icon={<IconBellRinging size={20} />} sx={{ mb: 2 }} action={<Button size="small" onClick={() => setFilter('product', String(d.productId))}>Read reviews</Button>}>
                    <b>Complaints about {d.title} jumped:</b> {d.spike.recent} in the last 7 days (usually about {d.spike.usual} a week)
                    {d.spike.topIssue ? `, mostly about ${labels[d.spike.topIssue]?.toLowerCase()}` : ''}.
                </Alert>
            ))}

            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
                {!data ? (
                    Array.from({ length: 4 }, (_, i) => <Skeleton key={i} variant="rounded" height={86} />)
                ) : (
                    <>
                        <Kpi icon={IconMessageReport} label="Reviews" value={data.reviews} hint={`${data.sentiment.neutral} neutral`} />
                        <Kpi icon={IconStar} label="Average rating" value={data.reviews ? `${data.avgRating} / 5` : '—'} hint={`${data.satisfaction}% gave 4★ or 5★`} bg="#FFF4D6" color="#8A5A00" />
                        <Kpi icon={IconMoodSmile} label="Positive" value={data.sentiment.positive} hint={data.reviews ? `${Math.round((data.sentiment.positive / data.reviews) * 100)}% of reviews` : ''} bg="#E8F6EE" color="#1E7A45" />
                        <Kpi icon={IconMoodSad} label="Negative" value={data.sentiment.negative} hint={data.reviews ? `${Math.round((data.sentiment.negative / data.reviews) * 100)}% of reviews` : ''} bg="#FDECEC" color="#B42318" />
                    </>
                )}
            </Box>

            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, mb: 2 }}>
                <Card title="What customers complain about">
                    {!data ? (
                        <Skeleton variant="rounded" height={240} />
                    ) : !Object.values(data.complaintsByTopic).some(Boolean) ? (
                        <EmptyState title="No complaints" hint="Complaints from reviews are sorted into topics here." />
                    ) : (
                        <Chart
                            type="bar"
                            height={240}
                            series={[{ name: 'Complaints', data: topics.map((k) => data.complaintsByTopic[k]) }]}
                            options={{
                                chart: { toolbar: { show: false }, fontFamily: 'inherit' },
                                plotOptions: { bar: { horizontal: true, borderRadius: 5, barHeight: '60%', distributed: true } },
                                colors: topics.map((k) => TOPIC_COLOR[k]),
                                legend: { show: false },
                                dataLabels: { enabled: true, style: { fontWeight: 700 } },
                                xaxis: { categories: topics.map((k) => labels[k]), labels: { formatter: (v) => String(Math.round(v)), style: { colors: '#8A877F' } } },
                                grid: { borderColor: '#F0EFEB' },
                                tooltip: { y: { formatter: (v) => `${v} complaint${v === 1 ? '' : 's'}` } }
                            }}
                        />
                    )}
                </Card>
                <Card title="Sentiment by week">
                    {!data ? (
                        <Skeleton variant="rounded" height={240} />
                    ) : !data.weekly.length ? (
                        <EmptyState title="No reviews yet" hint="Weekly sentiment appears once customers review dishes." />
                    ) : (
                        <Chart
                            type="bar"
                            height={240}
                            series={[
                                { name: 'Positive', data: data.weekly.map((w) => w.positive) },
                                { name: 'Neutral', data: data.weekly.map((w) => w.neutral) },
                                { name: 'Negative', data: data.weekly.map((w) => w.negative) }
                            ]}
                            options={{
                                chart: { stacked: true, toolbar: { show: false }, fontFamily: 'inherit' },
                                colors: ['#2E9A57', '#C9C6BE', '#E5484D'],
                                plotOptions: { bar: { borderRadius: 4, columnWidth: '50%' } },
                                dataLabels: { enabled: false },
                                xaxis: { categories: data.weekly.map((w) => w.week.replace(/^\d{4}-/, '')), labels: { style: { colors: '#8A877F' } } },
                                yaxis: { labels: { formatter: (v) => String(Math.round(v)) } },
                                legend: { position: 'top', horizontalAlign: 'right' },
                                grid: { borderColor: '#F0EFEB' }
                            }}
                        />
                    )}
                </Card>
            </Box>

            <Card title="Most complained-about dishes" sx={{ mb: 2 }}>
                {!data ? (
                    <Skeleton variant="rounded" height={160} />
                ) : !data.mostComplained.length ? (
                    <EmptyState title="No dish complaints" hint="Dishes with negative reviews appear here." />
                ) : (
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    <TableCell>Dish</TableCell>
                                    <TableCell align="center">Complaints</TableCell>
                                    <TableCell align="center">Reviews</TableCell>
                                    <TableCell align="center">Avg rating</TableCell>
                                    <TableCell>Main issue</TableCell>
                                    <TableCell>Last 7 days</TableCell>
                                    <TableCell />
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {data.mostComplained.map((d) => (
                                    <TableRow key={d.productId} hover>
                                        <TableCell>
                                            <Stack direction="row" spacing={1.25} alignItems="center">
                                                <Avatar variant="rounded" src={imageUrl(d.image)} alt="" sx={{ width: 36, height: 36, borderRadius: '9px', bgcolor: '#FFF3D1' }} />
                                                <Typography sx={{ fontWeight: 600, fontSize: '0.875rem' }}>{d.title}</Typography>
                                            </Stack>
                                        </TableCell>
                                        <TableCell align="center" sx={{ fontWeight: 700, color: '#B42318' }}>{d.negative}</TableCell>
                                        <TableCell align="center">{d.reviews}</TableCell>
                                        <TableCell align="center">{d.avgRating}</TableCell>
                                        <TableCell>{d.topIssue ? <Chip size="small" label={labels[d.topIssue]} sx={{ bgcolor: `${TOPIC_COLOR[d.topIssue]}1A`, color: TOPIC_COLOR[d.topIssue], fontWeight: 600 }} /> : '—'}</TableCell>
                                        <TableCell>
                                            {d.spike?.spiking ? <StatusPill tone="danger" label={`Rising: ${d.spike.recent}`} /> : <Typography sx={{ fontSize: '0.8rem', color: '#6B6B6B' }}>{d.spike?.recent ?? 0}</Typography>}
                                        </TableCell>
                                        <TableCell align="right">
                                            <Button size="small" onClick={() => setFilter('product', String(d.productId))}>Reviews</Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Box>
                )}
            </Card>

            <Card
                title="Weekly satisfaction report"
                sx={{ mb: 2 }}
                action={
                    <TextField select size="small" value={week} onChange={(e) => setWeek(Number(e.target.value))} sx={{ minWidth: 170 }} aria-label="Report week">
                        <MenuItem value={0}>This week so far</MenuItem>
                        <MenuItem value={1}>Last week</MenuItem>
                        {[2, 3, 4, 5, 6, 7].map((w) => <MenuItem key={w} value={w}>{w} weeks ago</MenuItem>)}
                    </TextField>
                }
            >
                {!report ? (
                    <Skeleton variant="rounded" height={200} />
                ) : !report.reviews ? (
                    <EmptyState title={`No reviews for ${report.period.label}`} hint="Pick another week to see its report." />
                ) : (
                    <Box>
                        <Typography sx={{ fontSize: '0.8rem', color: '#6B6B6B', mb: 1.5 }}>{report.period.label}</Typography>
                        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
                            {[
                                ['Satisfaction', `${report.satisfaction}%`, <Change key="c" value={report.change.satisfaction} unit=" pts" />],
                                ['Average rating', `${report.avgRating} / 5`, <Change key="c" value={report.change.avgRating} />],
                                ['Reviews', report.reviews, <Change key="c" value={report.change.reviews} />],
                                ['Negative reviews', report.negative, null]
                            ].map(([label, value, change]) => (
                                <Box key={label} sx={{ p: 1.5, borderRadius: '12px', bgcolor: '#FAF9F6' }}>
                                    <Typography sx={{ fontSize: '0.72rem', color: '#6B6B6B' }}>{label}</Typography>
                                    <Typography sx={{ fontSize: '1.2rem', fontWeight: 800 }}>{value}</Typography>
                                    {change && <Box>{change} <Typography component="span" sx={{ fontSize: '0.7rem', color: '#8A877F' }}>vs week before</Typography></Box>}
                                </Box>
                            ))}
                        </Box>

                        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, mb: 2 }}>
                            <Box>
                                <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.75 }}>Top issues</Typography>
                                {report.topComplaints.length ? report.topComplaints.slice(0, 4).map((c) => (
                                    <Stack key={c.topic} direction="row" justifyContent="space-between" sx={{ py: 0.5, borderBottom: '1px solid #F0EFEB', fontSize: '0.85rem' }}>
                                        <span style={{ color: TOPIC_COLOR[c.topic], fontWeight: 600 }}>{c.label}</span>
                                        <span>{c.count}</span>
                                    </Stack>
                                )) : <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B' }}>No complaints this week.</Typography>}
                            </Box>
                            <Box>
                                <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 0.75 }}>Customer favourites</Typography>
                                {report.mostPraised.length ? report.mostPraised.slice(0, 4).map((d) => (
                                    <Stack key={d.productId} direction="row" justifyContent="space-between" sx={{ py: 0.5, borderBottom: '1px solid #F0EFEB', fontSize: '0.85rem' }}>
                                        <span>{d.title}</span>
                                        <span style={{ color: '#1E7A45', fontWeight: 600 }}>{d.positive} positive</span>
                                    </Stack>
                                )) : <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B' }}>No positive reviews this week.</Typography>}
                            </Box>
                        </Box>

                        <Typography sx={{ fontWeight: 700, fontSize: '0.85rem', mb: 1, display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <IconBulb size={18} color="#E3A100" /> Suggested improvements
                            {report.suggestions[0]?.by === 'ai' && <Chip size="small" label="AI" sx={{ ml: 0.5, height: 18, fontSize: '0.65rem' }} />}
                        </Typography>
                        {report.suggestions.length ? (
                            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
                                {report.suggestions.map((s, i) => (
                                    <Box key={i} sx={{ p: 1.5, borderRadius: '12px', border: '1px solid #F0EFEB', borderLeft: `4px solid ${TOPIC_COLOR[s.topic] || '#E3A100'}` }}>
                                        <Typography sx={{ fontWeight: 700, fontSize: '0.85rem' }}>{s.title}</Typography>
                                        <Typography sx={{ fontSize: '0.8rem', color: '#55534E' }}>{s.detail}</Typography>
                                    </Box>
                                ))}
                            </Box>
                        ) : (
                            <Typography sx={{ fontSize: '0.85rem', color: '#6B6B6B' }}>Nothing to fix this week. Keep it up.</Typography>
                        )}
                    </Box>
                )}
            </Card>

            <Card
                title={productTitle ? `Reviews of ${productTitle}` : 'Reviews'}
                action={
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                        {filters.product && <Button size="small" onClick={() => setFilter('product', '')}>All dishes</Button>}
                        <TextField select size="small" label="Sentiment" value={filters.sentiment} onChange={(e) => setFilter('sentiment', e.target.value)} sx={{ minWidth: 130 }}>
                            <MenuItem value="">All</MenuItem>
                            <MenuItem value="positive">Positive</MenuItem>
                            <MenuItem value="neutral">Neutral</MenuItem>
                            <MenuItem value="negative">Negative</MenuItem>
                        </TextField>
                        <TextField select size="small" label="Complaint" value={filters.topic} onChange={(e) => setFilter('topic', e.target.value)} sx={{ minWidth: 150 }}>
                            <MenuItem value="">Any</MenuItem>
                            {Object.entries(labels).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
                        </TextField>
                        <Tooltip title="Reload">
                            <Button size="small" onClick={() => setReload((n) => n + 1)} aria-label="Reload"><IconRefresh size={18} /></Button>
                        </Tooltip>
                    </Stack>
                }
            >
                {!list ? (
                    <Skeleton variant="rounded" height={200} />
                ) : !list.reviews.length ? (
                    <EmptyState title="No reviews match" hint="Try another filter or date range." />
                ) : (
                    <>
                        <Stack divider={<Box sx={{ borderTop: '1px solid #F0EFEB' }} />}>
                            {list.reviews.map((r) => (
                                <Box key={r._id} sx={{ py: 1.5, display: 'flex', gap: 1.5, alignItems: 'flex-start' }} data-testid="feedback-review">
                                    <Avatar variant="rounded" src={imageUrl(r.product?.image)} alt="" sx={{ width: 40, height: 40, borderRadius: '10px', bgcolor: '#FFF3D1' }} />
                                    <Box sx={{ flex: 1, minWidth: 0 }}>
                                        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                                            <Typography sx={{ fontWeight: 700, fontSize: '0.85rem' }}>{r.product?.title || 'Removed dish'}</Typography>
                                            <Typography sx={{ color: '#E3A100', fontSize: '0.85rem', letterSpacing: 1 }} aria-label={`${r.rating} stars`}>{stars(r.rating)}</Typography>
                                            {r.analysis && <StatusPill tone={SENTIMENT_TONE[r.analysis.sentiment]} label={r.analysis.sentiment} />}
                                            {(r.analysis?.complaints || []).map((c) => (
                                                <Chip key={c} size="small" label={labels[c] || c} sx={{ height: 20, fontSize: '0.7rem', bgcolor: `${TOPIC_COLOR[c]}1A`, color: TOPIC_COLOR[c], fontWeight: 600 }} />
                                            ))}
                                        </Stack>
                                        <Typography sx={{ fontSize: '0.875rem', mt: 0.5 }}>{r.review}</Typography>
                                        <Typography sx={{ fontSize: '0.72rem', color: '#8A877F', mt: 0.25 }}>
                                            {r.customer} · {day(r.createdAt)}{r.analysis ? ` · read by ${r.analysis.by === 'ai' ? 'AI' : 'keyword rules'}` : ' · not analysed yet'}
                                        </Typography>
                                    </Box>
                                </Box>
                            ))}
                        </Stack>
                        <ListFooter page={list.page} totalPages={list.totalPages} total={list.total} perPage={10} onChange={setPage} />
                    </>
                )}
            </Card>
        </Box>
    );
}
