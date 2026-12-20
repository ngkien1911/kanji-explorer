<script lang="ts">
  import { calendar, metrics, type Report, type Metric } from '@/lib/traffic';
  let { report, loading, refresh }: { report: Report; loading: boolean; refresh: () => void } = $props();
  const keys = Object.keys(metrics) as Metric[];
  let days = $state(30);
  let metric = $state<Metric>('page_views');
  let selected = $state('');
  const daily = $derived(calendar(report.daily, days));
  const peak = $derived(Math.max(1, ...daily.map(d => d[metric])));
  const current = $derived(daily.find(d => d.day === selected) ?? daily[daily.length - 1]);
  const fmt = (n: number) => n.toLocaleString('vi-VN');
  const date = (day: string) => day.slice(5).split('-').reverse().join('/');
</script>

<section aria-busy={loading}>
  <header>
    <h2>Lưu lượng truy cập</h2>
    <select aria-label="Khoảng thời gian biểu đồ" bind:value={days}>
      {#each [7,14,30] as n}<option value={n}>{n} ngày qua</option>{/each}
    </select>
    <button class="secondary-btn" disabled={loading} onclick={refresh}>{loading ? 'Đang tải…' : '↻ Làm mới'}</button>
  </header>
  <div class="kpi-grid">
    {#each keys as key}
      <button class="kpi-card" aria-pressed={key === metric} onclick={() => metric = key}>
        <small>{metrics[key]}</small>
        <strong>{fmt(daily.reduce((sum,d) => sum + Number(d[key]), 0))}</strong>
      </button>
    {/each}
  </div>
  <div class="seo-card">
    <header>
      <h3>{metrics[metric]} theo ngày</h3>
      <output>{date(current.day)} · {fmt(current[metric])} lượt</output>
    </header>
    {#if daily.some(d => d[metric])}
      <div class="chart">
        {#each daily as d}
          <button aria-label={date(d.day) + ' · ' + fmt(d[metric]) + ' lượt'} aria-pressed={d.day === current.day}
            onmouseenter={() => selected = d.day} onfocus={() => selected = d.day} onclick={() => selected = d.day}>
            <i style:height={100 * d[metric] / peak + '%'}></i>
          </button>
        {/each}
      </div>
      <div class="axis"><span>{date(daily[0].day)}</span><span>{date(daily[Math.floor(days/2)].day)}</span><span>{date(daily[days-1].day)}</span></div>
    {:else}
      <p>Chưa có dữ liệu cho chỉ số này trong khoảng đã chọn.</p>
    {/if}
    <small>Ngày tính theo UTC, gồm cả hôm nay. Mỗi lần tải trang được tính một lượt xem.</small>
  </div>
  <h3>Xếp hạng trong 30 ngày qua</h3>
  <p>Trang và nguồn truy cập dựa trên {fmt(report.sampleSize)} lượt xem gần nhất (tối đa 1.000).</p>
  <div class="admin-grid-2">
    {@render ranking('Trang được xem', report.pages)}
    {@render ranking('Nguồn truy cập', report.sources)}
    {@render ranking('Kanji được mở trong lưới', report.topKanji.map(x => [x.kanji_char, x.opens]), true)}
    {@render ranking('Từ khóa không có kết quả', report.topMisses.map(x => [x.query, x.misses]))}
  </div>
</section>

{#snippet ranking(title: string, rows: [string, number][], kanji = false)}
  <article class="seo-card">
    <h3>{title}</h3>
    {#each rows as [label,count]}
      <div class="entry">
        {#if kanji && /^\p{Script=Han}$/u.test(label)}
          <a href={'/kanji/' + encodeURIComponent(label)} lang="ja">{label}</a>
        {:else}<span>{label}</span>{/if}
        <b>{fmt(count)}</b>
      </div>
    {:else}<p>Chưa có dữ liệu.</p>{/each}
  </article>
{/snippet}

<style>
  h2,h3 { margin:0 auto 0 0; letter-spacing:-.03em; }
  h2 { font-size:23px; }
  h3 { font-size:17px; }
  header,.axis,.entry { display:flex; align-items:center; gap:10px; justify-content:space-between; }
  header { flex-wrap:wrap; margin-bottom:18px; }
  select { padding:9px; border:1px solid var(--rule); border-radius:10px; font:inherit; background:white; }
  button { cursor:pointer; color:inherit; text-align:left; }
  .kpi-card[aria-pressed=true] { background:#123b40; color:white; }
  .kpi-card[aria-pressed=true] small { color:#bde9e3; }
  .chart { height:190px; display:flex; gap:clamp(2px,.6vw,9px); background:repeating-linear-gradient(to top,var(--rule) 0 1px,transparent 1px 25%); }
  .chart button { flex:1; display:flex; align-items:flex-end; padding:0; background:transparent; border:0; min-width:0; }
  i { display:block; width:100%; background:#72bcb4; border-radius:5px 5px 0 0; }
  .chart button[aria-pressed=true] i { background:#09675f; }
  small,p,.axis { font-size:13px; color:var(--muted); }
  .axis { margin:8px 0 16px; }
  output,b { font:600 14px var(--mono); color:var(--teal); }
  article { min-width:0; margin:0; }
  .entry { border-top:1px solid var(--rule); padding:12px 0; font-size:14px; overflow-wrap:anywhere; }
  article h3 { margin-bottom:16px; }
  a { font:700 21px var(--jp); }
  @media(max-width:650px) {
    .kpi-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
    .kpi-card { padding:12px; }
    .kpi-card strong { font-size:23px; }
    h2 { width:100%; }
  }
</style>
