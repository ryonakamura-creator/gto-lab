/**
 * 検索から来た人向けの解説ページの一覧。
 * 本文は guide/<slug>/index.html。ページを増やすときは、ここに 1 件足して、本文のファイルを作る。
 * <head>・ヘッダー・フッター・サイトマップは、ここの内容から vite.config.ts がビルド時に作る。
 */
export const SITE_URL = 'https://ryonakamura-creator.github.io/gto-lab/';

export interface Guide {
  slug: string;
  /** リンクに出す短い名前 */
  label: string;
  /** 検索結果に出るページ名 */
  title: string;
  /** 検索結果に出る説明文 */
  description: string;
}

export const GUIDES: readonly Guide[] = [
  {
    slug: 'pot-odds',
    label: 'ポットオッズ',
    title: 'ポットオッズとは？計算方法と必要勝率の早見表',
    description: 'ポットオッズは、コールするのに最低限必要な勝率です。計算のしかたと、ベットの大きさごとの早見表を、具体例つきでやさしく解説します。',
  },
  {
    slug: 'outs',
    label: 'アウツ',
    title: 'アウツとは？数え方と「2倍・4倍の法則」の早見表',
    description: 'アウツは、次に出れば自分が逆転できるカードの枚数です。数え方と、完成する確率をすぐ出せる 2 倍・4 倍の法則を、早見表つきで解説します。',
  },
  {
    slug: 'equity',
    label: 'エクイティ（勝率）',
    title: 'ポーカーのエクイティ（勝率）とは？よくある対決の勝率一覧',
    description: 'エクイティは、ポットのうち平均して自分が取れる割合です。AA 対 KK、ペア対 AK など、よくある対決の勝率と使い方を解説します。',
  },
  {
    slug: 'mdf',
    label: 'MDF',
    title: 'MDF とは？ベットに降りすぎないための目安と早見表',
    description: 'MDF（ミニマム・ディフェンス頻度）は、相手のブラフを得にさせないために、降りずに続けるべき割合です。計算方法と早見表、使うときの注意を解説します。',
  },
  {
    slug: 'range',
    label: 'ハンドレンジ',
    title: 'ハンドレンジとは？読み方・書き方と相手の手の絞り方',
    description: 'ハンドレンジは、相手が持っていそうな手札の範囲です。TT+ や AKs などの書き方、何通りあるかの数え方、相手の手の絞り方を解説します。',
  },
];

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const guideUrl = (slug: string) => `${SITE_URL}guide/${slug}/`;

/** guide/<slug>/index.html の <!--guide:head--> などを、共通の部品に置き換える。 */
export function renderGuide(html: string, slug: string): string {
  const g = GUIDES.find((x) => x.slug === slug);
  if (!g) throw new Error(`src/guides.ts に "${slug}" がありません`);
  const title = escapeHtml(g.title);
  const description = escapeHtml(g.description);
  const head = `<meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title} | GTO Lab</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${guideUrl(slug)}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="GTO Lab" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${guideUrl(slug)}" />
    <meta property="og:image" content="${SITE_URL}ogp.png" />
    <meta property="og:locale" content="ja_JP" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>♠</text></svg>" />
    <link rel="stylesheet" href="/src/guide.css" />`;
  const header = `<header class="guide-top"><a class="guide-brand" href="../../">♠ GTO Lab</a><a href="../../#play">無料で練習する</a></header>`;
  const others = GUIDES.filter((x) => x.slug !== slug).map((x) => `<li><a href="../${x.slug}/">${escapeHtml(x.label)}</a></li>`).join('');
  const footer = `<nav class="guide-more" aria-label="ほかの解説"><h2>ほかの解説</h2><ul>${others}<li><a href="../../#glossary">用語集</a></li></ul></nav>
    <footer class="guide-foot">GTO Lab は、無料・登録なしで遊べるポーカーの練習アプリです。お金は賭けません。</footer>`;
  // 置き換える文字列に $ が入っても特別扱いされないよう、関数で渡す
  return html.replace('<!--guide:head-->', () => head).replace('<!--guide:header-->', () => header).replace('<!--guide:footer-->', () => footer);
}

/** 検索エンジンに渡すページの一覧（sitemap.xml） */
export function renderSitemap(): string {
  const urls = [SITE_URL, ...GUIDES.map((g) => guideUrl(g.slug))];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;
}
