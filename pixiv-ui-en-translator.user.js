// ==UserScript==
// @name         Pixiv / FANBOX / pixivcoban / Encyclopedia UI Translator (JA → EN)
// @namespace    https://github.com/Naitrate/pixiv-en-translator
// @version      1.3.3
// @description  Translates Pixiv, FANBOX, and Pixiv Encyclopedia UI to English, restores official Pixiv English tag translations & descriptions, auto-redirects dic.pixiv.net to en-dic.pixiv.net (or translates JP-only entries), and machine-translates pixivcoban — while keeping your Pixiv account language set to Japanese.
// @author       Naitrate
// @homepageURL  https://github.com/Naitrate/pixiv-en-translator
// @supportURL   https://github.com/Naitrate/pixiv-en-translator/issues
// @downloadURL  https://raw.githubusercontent.com/Naitrate/pixiv-en-translator/main/pixiv-ui-en-translator.user.js
// @updateURL    https://raw.githubusercontent.com/Naitrate/pixiv-en-translator/main/pixiv-ui-en-translator.user.js
// @license      MIT
// @match        https://www.pixiv.net/*
// @match        https://accounts.pixiv.net/*
// @match        https://dic.pixiv.net/*
// @match        https://www.fanbox.cc/*
// @match        https://*.fanbox.cc/*
// @match        https://coban.pixiv.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      translate.googleapis.com
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  const HOST = location.hostname;
  const IS_COBAN = HOST === 'coban.pixiv.net';
  const IS_ACCOUNT_PORTAL = HOST === 'accounts.pixiv.net';
  const IS_DIC = HOST === 'dic.pixiv.net';
  const IS_FANBOX = HOST === 'fanbox.cc' || HOST.endsWith('.fanbox.cc');
  const IS_PIXIV = HOST === 'www.pixiv.net';

  const HAS_JAPANESE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
  const STORAGE_ENABLED_KEY = 'px_ui_en_enabled';
  const STORAGE_DIC_REDIRECT_KEY = 'px_dic_en_redirect';
  const STORAGE_DIC_MT_KEY = 'px_dic_mt_enabled';
  const MT_CACHE_KEY = 'px_ui_mt_cache_v1';
  const TAG_CACHE_KEY = 'px_tag_en_cache_v1';
  const TAG_DESC_CACHE_KEY = 'px_tag_desc_en_cache_v1';
  const MAX_CACHE_ENTRIES = 3000;

  let enabled = localStorage.getItem(STORAGE_ENABLED_KEY) !== 'false';
  let dicAutoRedirect = localStorage.getItem(STORAGE_DIC_REDIRECT_KEY) !== 'false';
  let dicMtEnabled = localStorage.getItem(STORAGE_DIC_MT_KEY) !== 'false';
  let dicMtReady = false; // Delayed briefly on dic.pixiv.net so redirect runs first if an English article exists

  // Store original text/attributes so toggling off restores Japanese cleanly
  const originalTextMap = new WeakMap();
  const originalAttrMap = new WeakMap();

  /**
   * Machine translation fallback is ONLY enabled on:
   *  - coban.pixiv.net & accounts.pixiv.net
   *  - Pixiv / FANBOX pure-UI settings & payment routes
   *  - dic.pixiv.net when no official en-dic.pixiv.net article exists (toggleable)
   * Content pages on Pixiv & FANBOX strictly use the dictionary + official Pixiv English tag APIs.
   */
  function isMachineTranslatePage() {
    if (IS_COBAN || IS_ACCOUNT_PORTAL) return true;
    if (IS_DIC) return dicMtEnabled && dicMtReady;
    const path = location.pathname;
    if (IS_PIXIV) {
      return /^\/(settings|setting_|money|request\/manage)/.test(path);
    }
    if (IS_FANBOX) {
      return /^\/(manage|settings|payment|payments|user\/(settings|notification))/.test(path);
    }
    return false;
  }

  // =========================================================================
  // 0. CSS FOR REACT-SAFE ENGLISH TAG SUBTITLES
  // =========================================================================
  function injectTagStyles() {
    if (!IS_PIXIV) return;
    const style = document.createElement('style');
    style.id = 'px-ui-en-tag-styles';
    style.textContent = `
      html.px-ui-en-active [data-px-en-tag]::after {
        content: " " attr(data-px-en-tag);
        color: #858585;
        font-weight: 400;
        font-size: 0.88em;
        margin-left: 4px;
        text-decoration: none;
      }
      html.px-ui-en-active h1[data-px-en-tag]::after,
      html.px-ui-en-active h2[data-px-en-tag]::after,
      html.px-ui-en-active [data-px-en-tag-heading]::after {
        content: " " attr(data-px-en-tag-heading);
        color: #858585;
        font-weight: 400;
        font-size: 0.65em;
        margin-left: 8px;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    document.documentElement.classList.toggle('px-ui-en-active', enabled);
  }

  // =========================================================================
  // 1. EXACT-MATCH UI DICTIONARY (Main Pixiv, FANBOX, Dic, Account, Coban)
  // =========================================================================
  const EXACT_DICT = {
    // --- Main Pixiv Left Sidebar & Top Navigation ---
    'ホーム': 'Home',
    'トップ': 'Top',
    'トップページ': 'Top page',
    'イラスト': 'Illustrations',
    'マンガ': 'Manga',
    'イラスト・マンガ': 'Illustrations & Manga',
    'イラスト・マンガ・うごくイラスト': 'Illustrations, Manga, Ugoira',
    'イラストのみ': 'Illustrations only',
    'マンガのみ': 'Manga only',
    'うごくイラスト': 'Ugoira',
    'うごくイラストのみ': 'Ugoira only',
    'うごイラ': 'Ugoira',
    '小説': 'Novels',
    '小説のみ': 'Novels only',
    'シリーズ': 'Series',
    'シリーズ一覧': 'Series',
    'ディスカバリー': 'Discovery',
    '発見': 'Discovery',
    'おすすめ': 'Recommended',
    'おすすめ作品': 'Recommended works',
    'おすすめユーザー': 'Recommended users',
    'フォロー': 'Follow',
    'フォローする': 'Follow',
    'フォロー中': 'Following',
    'フォロー解除': 'Unfollow',
    'フォロワー': 'Followers',
    'フォローユーザーの新着': 'New from following',
    'フォロー中のユーザー': 'Following',
    'フォロー新着': 'New from following',
    'マイピク': 'My pixiv',
    'マイピク限定': 'My pixiv only',
    'マイピク新着': 'New from My pixiv',
    'マイピク申請': 'Send My pixiv request',
    'ランキング': 'Rankings',
    '総合': 'Overall',
    'デイリー': 'Daily',
    'ウィークリー': 'Weekly',
    'マンスリー': 'Monthly',
    'ルーキー': 'Rookie',
    'オリジナル': 'Original',
    '男子に人気': 'Popular among men',
    '女子に人気': 'Popular among women',
    'トレンド': 'Trends',
    '注目': 'Featured',
    'ピックアップ': 'Featured',
    'ピックアップ設定': 'Featured settings',
    'ピックアップを追加': 'Add to featured',
    '人気': 'Popular',
    '人気作品': 'Popular works',
    '人気のタグ': 'Popular tags',
    '注目のタグ': 'Featured tags',
    '注目タグ': 'Featured tags',
    '新着': 'Latest',
    '新着作品': 'Latest works',
    'みんなの新着': 'Latest from everyone',
    '関連作品': 'Related works',
    '同じ作者の他の作品': 'Other works by this artist',
    'この作品を見た人におすすめ': 'Recommended for viewers',
    'リクエスト': 'Requests',
    'pixivリクエスト': 'pixiv Requests',
    'リクエスト管理': 'Manage requests',
    'リクエストを送る': 'Send request',
    'リクエスト募集中': 'Accepting requests',
    'コンテスト': 'Contests',
    '開催中のコンテスト': 'Ongoing contests',
    '募集中のコンテスト': 'Open contests',
    '終了したコンテスト': 'Past contests',
    '結果発表': 'Results',
    'ユーザー企画': 'User events',
    '企画': 'Events',
    '描き方': 'Tutorials',
    '創作アイディア': 'Drawing ideas',
    '今日のお題': "Today's theme",
    'pixiv今日のお題': "pixiv Today's Theme",
    'お題': 'Themes',
    'スケッチを描く': 'Draw a sketch',
    'ピクシブ百科事典': 'pixiv Encyclopedia',
    'pixiv百科事典': 'pixiv Encyclopedia',
    'ピクシブ百科事典で見る': 'View on pixiv Encyclopedia',
    'pixivコミック': 'pixiv Comic',
    'pixivノベル': 'pixiv Novel',
    'お知らせ': 'Notifications',
    'お知らせ一覧': 'Announcements',
    'メッセージ': 'Messages',
    'メッセージを送る': 'Send message',
    '受信トレイ': 'Inbox',
    '送信済み': 'Sent',
    'メッセージを入力': 'Type a message',
    'まだメッセージはありません': 'No messages yet',
    '検索': 'Search',
    '検索する': 'Search',
    '作品を検索': 'Search works',
    'イラスト・マンガを検索': 'Search illustrations & manga',
    'イラストを検索': 'Search illustrations',
    'マンガを検索': 'Search manga',
    '小説を検索': 'Search novels',
    'ユーザーを検索': 'Search users',
    'タグを検索': 'Search tags',
    'クリエイターを検索': 'Search creators',
    'キーワードを入力': 'Enter keywords',
    '高度な検索': 'Advanced search',
    'キーワードをすべて含む': 'Include all keywords',
    'キーワードのいずれかを含む': 'Include any keyword',
    'キーワードを含まない': 'Exclude keywords',
    '対象': 'Search target',
    '作品の種類': 'Work type',
    '条件をリセット': 'Reset filters',
    '条件をクリア': 'Clear filters',
    'アプリをダウンロード': 'Download app',
    '公式アカウント': 'Official accounts',
    '広告掲載': 'Advertise',
    '採用情報': 'Careers',

    // --- User Dropdown Menu ---
    'ダッシュボード': 'Dashboard',
    '自分の作品': 'My works',
    '作品の管理': 'Manage works',
    'ブックマーク': 'Bookmarks',
    'ブックマーク管理': 'Manage bookmarks',
    '閲覧履歴': 'Browsing history',
    'しおり': 'Novel bookmarks',
    'お金管理': 'Manage funds',
    '言語': 'Language',
    '日本語': 'Japanese',
    'ダークテーマ': 'Dark theme',
    'ダークモード': 'Dark mode',
    'ライトテーマ': 'Light theme',
    'ライトモード': 'Light mode',
    'テーマ': 'Theme',
    '設定': 'Settings',
    'pixivプレミアム': 'pixiv Premium',
    'pixivプレミアムの機能': 'pixiv Premium features',
    'プレミアム': 'Premium',
    'プレミアム登録': 'Subscribe to Premium',
    'フィードバックを送る': 'Send feedback',
    'アクセス解析': 'Analytics',
    'ログイン': 'Log in',
    'ログアウト': 'Log out',
    '新規登録': 'Sign up',

    // --- Common Buttons & Actions ---
    'すべて': 'All',
    'すべて見る': 'See all',
    'すべての作品': 'All works',
    'もっと見る': 'Show more',
    '続きを見る': 'See more',
    '続きを読む': 'Read more',
    '折りたたむ': 'Collapse',
    '閉じる': 'Close',
    '戻る': 'Back',
    '前へ': 'Previous',
    '次へ': 'Next',
    '最初へ': 'First',
    '最後へ': 'Last',
    '完了': 'Done',
    '保存': 'Save',
    '保存する': 'Save',
    '変更を保存': 'Save changes',
    '変更を保存する': 'Save changes',
    '変更': 'Change',
    '変更する': 'Change',
    '編集': 'Edit',
    '編集する': 'Edit',
    '削除': 'Delete',
    '削除する': 'Delete',
    '解除': 'Remove',
    '解除する': 'Remove',
    '追加': 'Add',
    '追加する': 'Add',
    '作成': 'Create',
    '作成する': 'Create',
    '送信': 'Send',
    '送信する': 'Send',
    '投稿': 'Post',
    '投稿する': 'Post',
    '作品を投稿': 'Submit work',
    'イラストを投稿': 'Submit illustration',
    'マンガを投稿': 'Submit manga',
    'うごイラを投稿': 'Submit ugoira',
    '小説を投稿': 'Submit novel',

    // --- Upload / Submit Work Pages (Illust, Manga, Ugoira, Novel) ---
    'タイトル': 'Title',
    'タイトルを翻訳': 'Translate title',
    'キャプションを書く': 'Write a caption',
    'キャプションを翻訳': 'Translate caption',
    'タイトル・キャプションを翻訳': 'Translate title & caption',
    '必須': 'Required',
    '任意': 'Optional',
    '画像を追加': 'Add images',
    'アップロードできます': 'can be uploaded',
    '他のユーザーによるタグ編集を受け付けない': 'Prevent other users from editing tags',
    '年齢制限とはなんですか': 'What is age restriction?',
    'AI生成作品とはなんですか': 'What are AI-generated works?',
    '公開範囲': 'Visibility',
    '作品コメント': 'Comments',
    '他のユーザーによるコレクションへの掲載を受け付ける': 'Allow others to add to collections',
    '他のユーザーによるコレクションへの掲載': 'Allow others to add to collections',
    '受け付ける': 'Allow',
    'コレクションとはなんですか': 'What are collections?',
    'オリジナル作品': 'Original work',
    '作品の言語': 'Work language',
    '本文から自動判定': 'Auto-detect from body text',
    '英語': 'English',
    '韓国語': 'Korean',
    '中国語（簡体字）': 'Chinese (Simplified)',
    '中国語（繁体字）': 'Chinese (Traditional)',
    'シリーズを作成': 'Create series',
    '1. ファイルのアップロード': '1. Upload files',
    '2. 情報入力': '2. Enter details',
    '3. 投稿する': '3. Post',
    '画像を複数選択': 'Select multiple images',
    'アニメーションGIF': 'Animated GIF',
    'PNG形式、JPEG形式のイラストを動かすことができます。': 'You can animate PNG and JPEG illustrations. ',
    'うごくイラストのサンプルはこちら': 'View Ugoira sample',
    '投稿に失敗した場合、容量・枚数を変更するか、現在お使いのブラウザ以外で投稿をお試しください。それでも投稿できない場合、エラーの内容など具体的な状況を':
      'If posting fails, try adjusting file size/count or using another browser. If it still fails, please send error details via the ',
    'お問い合わせフォーム': 'contact form',
    'からご連絡ください。': '.',
    'ご自身が手がけた作品か許諾が取れている作品のみ投稿してください。':
      'Only post works you created or have permission to post. ',
    'に違反する作品は削除の対象となります。': ' — violating works may be deleted.',
    'ファイルのアップロードに時間がかかる場合があります。': 'File uploads may take some time.',
    '投稿形式': 'Posting format',
    'シリーズ作品': 'Series',
    '読み切り作品': 'Standalone',
    '連載作品や短編集の一編などいくつかにわかれた作品を書くときはシリーズ作品を選択してください。':
      'Select "Series" when writing multi-part works such as serials or short story collections.',
    'シリーズ作品を投稿する場合、はじめにシリーズを作成する必要があります。':
      'To post a series work, you must create a series first.',
    '表現内容': 'Content',
    'シナリオ・登場人物・設定等を含め、すべてを自身で創作した作品（一次創作）の場合は選択してください。':
      'Select if the entire work (story, characters, setting, etc.) is your own original creation.',
    '表紙': 'Cover',
    '表紙のプレビュー': 'Cover preview',
    'プレビュー': 'Preview',
    '詳細設定': 'Advanced settings',
    '下書きに表紙情報は保存されません。': 'Cover settings are not saved in drafts.',
    '下書きや予約投稿をご利用の場合、イメージレスポンスは設定できません。':
      'Image responses cannot be set for drafts or scheduled posts.',
    'キャンセル': 'Cancel',
    '確認': 'Confirm',
    '確認する': 'Confirm',
    '適用': 'Apply',
    '適用する': 'Apply',
    '更新': 'Update',
    '更新する': 'Update',
    '再読み込み': 'Reload',
    'リセット': 'Reset',
    'コピー': 'Copy',
    'リンクをコピー': 'Copy link',
    'URLをコピー': 'Copy URL',
    'シェア': 'Share',
    '共有': 'Share',
    'ダウンロード': 'Download',
    '通報': 'Report',
    '通報する': 'Report',
    'ミュート': 'Mute',
    'ミュートする': 'Mute',
    'ブロック': 'Block',
    'ブロックする': 'Block',
    '非表示': 'Hide',
    '表示': 'Show',
    '表示する': 'Show',
    '表示しない': 'Hide',
    'オン': 'On',
    'オフ': 'Off',
    '詳細': 'Details',
    '詳細を見る': 'View details',
    'はい': 'Yes',
    'いいえ': 'No',
    '無料': 'Free',
    '有料': 'Paid',
    '読み込み中...': 'Loading...',
    '読み込み中': 'Loading',

    // --- Bookmarks, Likes, Comments, Badges, Viewer ---
    'あなた': 'You',
    '作者': 'Author',
    'いいね！': 'Like',
    'いいね': 'Like',
    'いいね済み': 'Liked',
    'ブックマークに追加': 'Add to bookmarks',
    'ブックマークに追加する': 'Add to bookmarks',
    'ブックマークに追加しました': 'Added to bookmarks',
    'ブックマークを編集': 'Edit bookmark',
    'ブックマークを解除': 'Remove bookmark',
    'ブックマーク登録': 'Bookmark',
    'ブックマーク編集': 'Edit bookmark',
    'ブックマーク数': 'Bookmarks',
    'ブックマークが新しい順': 'Newest bookmarks',
    'ブックマークが古い順': 'Oldest bookmarks',
    '投稿が新しい順': 'Newest works',
    '投稿が古い順': 'Oldest works',
    '公開ブックマークのみ': 'Public bookmarks only',
    '非公開ブックマークのみ': 'Private bookmarks only',
    'すべてのブックマーク': 'All bookmarks',
    'ブックマーク期間': 'Bookmark date',
    '公開でブックマーク': 'Public bookmark',
    '非公開でブックマーク': 'Private bookmark',
    '公開': 'Public',
    '非公開': 'Private',
    '全体に公開': 'Public',
    'ログインユーザーに公開': 'Logged-in users only',
    'マイピクに公開': 'My pixiv only',
    'フォロワーに公開': 'Followers only',
    '公開ブックマーク': 'Public bookmarks',
    '非公開ブックマーク': 'Private bookmarks',
    'コレクション': 'Collections',
    'タグ': 'Tags',
    'タグ一覧': 'Tag list',
    'タグを編集': 'Edit tags',
    'タグを追加': 'Add tag',
    'タグをつける': 'Add tags',
    'タグなし': 'Untagged',
    'お気に入りタグ': 'Favorite tags',
    'お気に入りタグを編集': 'Edit favorite tags',
    'お気に入りタグに追加': 'Add to favorite tags',
    'お気に入りタグから削除': 'Remove from favorite tags',
    'おすすめタグ': 'Suggested tags',
    '登録済みタグ': 'Saved tags',
    '自分のブックマークタグ': 'My bookmark tags',
    '作品タグ': 'Work tags',
    'ブックマークタグ': 'Bookmark tags',
    'コメント': 'Comments',
    'コメントを見る': 'View comments',
    'コメントする': 'Comment',
    'コメントを投稿': 'Post comment',
    'コメントを投稿する': 'Post comment',
    'コメントを書く': 'Write a comment',
    'コメントを入力': 'Enter a comment',
    'スタンプ': 'Stickers',
    '絵文字': 'Emoji',
    '返信': 'Reply',
    '返信する': 'Reply',
    '元のサイズで表示': 'View original size',
    'ページ一覧': 'Page list',
    '目次': 'Table of contents',
    '文字サイズ': 'Font size',
    '縦書き': 'Vertical',
    '横書き': 'Horizontal',
    '背景色': 'Background color',
    '小説を読む': 'Read novel',
    'シリーズを見る': 'View series',
    '前の作品': 'Previous work',
    '次の作品': 'Next work',
    '作品の情報': 'Work info',
    '投稿日時': 'Posted on',
    '使用ツール': 'Tools used',

    // --- Search, Filters & Sorting ---
    '検索結果': 'Search results',
    '検索オプション': 'Search options',
    'フィルター': 'Filters',
    '絞り込み': 'Filter',
    '絞り込む': 'Filter',
    '並び替え': 'Sort by',
    '新しい順': 'Newest',
    '古い順': 'Oldest',
    '人気順': 'Most popular',
    '新着順': 'Newest',
    '期間': 'Period',
    '期間を指定': 'Specify period',
    '開始日': 'Start date',
    '終了日': 'End date',
    '全期間': 'All time',
    '今日': 'Today',
    '昨日': 'Yesterday',
    '今週': 'This week',
    '今月': 'This month',
    '過去1日': 'Past 24 hours',
    '過去1週間': 'Past week',
    '過去1か月': 'Past month',
    '全年齢': 'All ages',
    '全年齢のみ': 'All ages only',
    '年齢制限': 'Age restriction',
    '年齢制限作品': 'Age-restricted works',
    '年齢制限なし': 'All ages',
    'R-18作品': 'R-18 works',
    '部分一致': 'Partial match',
    '完全一致': 'Exact match',
    'タグ（部分一致）': 'Tags (partial match)',
    'タグ（完全一致）': 'Tags (exact match)',
    'タイトル・キャプション': 'Title & caption',
    '本文': 'Body text',
    'ユーザー名': 'Username',
    'サイズ': 'Size',
    '比率': 'Aspect ratio',
    '縦長': 'Portrait',
    '横長': 'Landscape',
    '正方形': 'Square',
    'ツール': 'Tools',
    'AI生成': 'AI-generated',
    'AI生成作品': 'AI-generated works',
    'AI生成作品を表示': 'Show AI-generated works',
    'AI生成作品を表示する': 'Show AI-generated works',
    'AI生成作品を非表示': 'Hide AI-generated works',
    'AI生成作品を減らす': 'Show fewer AI-generated works',
    'AI生成作品の表示設定': 'AI-generated work display settings',
    '作品': 'Works',
    'ユーザー': 'Users',
    'プロフィール': 'Profile',
    'プロフィールを見る': 'View profile',
    'プロフィールを閉じる': 'Close profile',
    'プロフィールページ': 'profile page',
    'キャプション': 'Caption',
    '閲覧数': 'Views',

    // --- Settings Page & Subtabs ---
    'アカウント': 'Account',
    'アカウント設定': 'Account settings',
    'ユーザー設定': 'User settings',
    'プロフィール設定': 'Profile settings',
    'プロフィールを編集': 'Edit profile',
    'カバー画像を編集': 'Edit cover image',
    'アイコンを編集': 'Edit icon',
    '基本設定': 'General settings',
    '閲覧と表示': 'Browsing & display',
    '投稿と公開': 'Posting & visibility',
    'プライバシー': 'Privacy',
    '連携サービス': 'Connected services',
    '表示設定': 'Display settings',
    '通知設定': 'Notification settings',
    'メール通知': 'Email notifications',
    'メール通知設定': 'Email notification settings',
    'プッシュ通知': 'Push notifications',
    'プッシュ通知設定': 'Push notification settings',
    'プライバシー設定': 'Privacy settings',
    'セキュリティ設定': 'Security settings',
    'ミュート設定': 'Mute settings',
    'ブロック設定': 'Block settings',
    'ブロックしているユーザー': 'Blocked users',
    '閲覧制限': 'Viewing restrictions',
    '年齢制限設定': 'Age restriction settings',
    '年齢制限作品を表示する': 'Show age-restricted works',
    '年齢制限作品（R-18）': 'Age-restricted works (R-18)',
    'グロテスク表現を含む作品（R-18G）': 'Grotesque works (R-18G)',
    'センシティブな内容を含む可能性のある作品': 'Works that may contain sensitive content',
    'センシティブな内容を含む可能性のある作品を表示': 'Show works that may contain sensitive content',
    'サムネイルをぼかす': 'Blur thumbnails',
    '言語設定': 'Language settings',
    '言語と地域': 'Language & region',
    'pixivアカウントを管理': 'Manage pixiv account',
    'アカウント情報や、ログインとセキュリティに関する設定をアカウントポータルで管理できます。':
      'You can manage your account info, login, and security settings in the Account Portal.',
    'アカウントポータルで設定': 'Manage in Account Portal',
    '登録情報': 'Account details',
    'メールアドレス': 'Email address',
    'パスワード': 'Password',
    'パスワードを変更': 'Change password',
    '二段階認証': 'Two-factor authentication',
    '外部サービス連携': 'Connected accounts',
    '検索エンジンのインデックス': 'Search engine indexing',
    'アクティビティの公開': 'Activity visibility',

    // --- Profile Details, Edit Profile & Workspace ---
    'ニックネーム': 'Nickname',
    'ニックネームは、': 'You can change your nickname on your ',
    'で変更できます。': '.',
    '自己紹介': 'Bio',
    'ウェブサイト': 'Website',
    '外部サービス': 'Social links',
    'サービスを追加': 'Add service',
    'Pawooアカウントへのリンクを表示': 'Show link to Pawoo account',
    'でpixiv連携している場合、Pawooアカウントへのリンクを表示することができます。':
      ': If linked with pixiv, you can show a link to your Pawoo account.',
    '性別': 'Gender',
    '男性': 'Male',
    '女性': 'Female',
    'どちらも選ばない': 'Prefer not to say',
    '年齢': 'Age',
    '住所': 'Location',
    '生まれた年': 'Birth year',
    '誕生日': 'Birthday',
    '職業': 'Occupation',
    '作業環境': 'Workspace',
    '作業環境を編集': 'Edit workspace',
    'コンピュータ': 'Computer',
    'コンピューター': 'Computer',
    'モニター': 'Monitor',
    'ソフト': 'Software',
    'タブレット': 'Tablet',
    'ペンタブレット': 'Pen tablet',
    '液晶タブレット': 'Pen display',
    'マウス': 'Mouse',
    'スキャナー': 'Scanner',
    'プリンター': 'Printer',
    '机': 'Desk',
    '椅子': 'Chair',
    '机の上にあるもの': 'On my desk',
    '音楽': 'Music',
    '描画ツール': 'Drawing tools',
    '設定しない': 'Not set',
    '未設定': 'Not set',

    // Occupations
    'IT関係': 'IT / Tech',
    'クリエイター': 'Creator',
    '事務系': 'Office / Clerical',
    '技術系': 'Engineering / Technical',
    '営業・企画系': 'Sales / Planning',
    '販売・サービス系': 'Retail / Service',
    '専門職': 'Specialist / Professional',
    '自営業': 'Self-employed',
    '会社員': 'Company employee',
    '公務員': 'Civil servant',
    '経営者・役員': 'Executive / Manager',
    '主婦・主夫': 'Homemaker',
    'フリーター': 'Part-time worker',
    '無職': 'Unemployed',
    '大学生・院生': 'College / Grad student',
    '専門学校生': 'Vocational student',
    '高校生': 'High school student',
    '中学生': 'Middle school student',
    '小学生': 'Elementary school student',
    'その他': 'Other',

    // Countries & Regions
    '日本': 'Japan',
    'アメリカ合衆国': 'United States',
    'カナダ': 'Canada',
    'イギリス': 'United Kingdom',
    'オーストラリア': 'Australia',
    'ニュージーランド': 'New Zealand',
    'ドイツ': 'Germany',
    'フランス': 'France',
    'イタリア': 'Italy',
    'スペイン': 'Spain',
    'オランダ': 'Netherlands',
    'スウェーデン': 'Sweden',
    'ノルウェー': 'Norway',
    'フィンランド': 'Finland',
    'デンマーク': 'Denmark',
    'ポーランド': 'Poland',
    'スイス': 'Switzerland',
    'オーストリア': 'Austria',
    'ベルギー': 'Belgium',
    'アイルランド': 'Ireland',
    'ポルトガル': 'Portugal',
    'ロシア': 'Russia',
    'ウクライナ': 'Ukraine',
    '韓国': 'South Korea',
    '大韓民国': 'South Korea',
    '中国': 'China',
    '台湾': 'Taiwan',
    '香港': 'Hong Kong',
    'シンガポール': 'Singapore',
    'マレーシア': 'Malaysia',
    'タイ': 'Thailand',
    'インドネシア': 'Indonesia',
    'フィリピン': 'Philippines',
    'ベトナム': 'Vietnam',
    'インド': 'India',
    'ブラジル': 'Brazil',
    'メキシコ': 'Mexico',
    'アルゼンチン': 'Argentina',
    'チリ': 'Chile',
    'コロンビア': 'Colombia',
    '南アフリカ': 'South Africa',
    'トルコ': 'Turkey',
    'サウジアラビア': 'Saudi Arabia',
    'アラブ首長国連邦': 'United Arab Emirates',
    '海外': 'Overseas',

    // --- Pixiv Encyclopedia (dic.pixiv.net) UI ---
    '編集履歴': 'Edit history',
    '問題を報告': 'Report issue',
    '関連記事': 'Related articles',
    '親記事': 'Parent article',
    '子記事': 'Child articles',
    '兄弟記事': 'Sibling articles',
    '関連イラスト': 'Related illustrations',
    '関連タグ': 'Related tags',
    '概要': 'Overview',
    '人物': 'Character',
    'キャラクター': 'Character',
    'ゲーム': 'Game',
    'アニメ': 'Anime',
    '一般': 'General',
    '余談': 'Trivia',
    '記事を検索': 'Search articles',
    '新着記事': 'New articles',
    '人気記事': 'Popular articles',
    '急上昇': 'Trending',
    '見たまま、かんたんに編集ができるようになりました': 'You can now easily edit with visual editing',

    // Footer & Legal
    'お支払い': 'Payment',
    '支払い': 'Payment',
    'お支払い方法': 'Payment method',
    '支払い方法': 'Payment method',
    'お支払い履歴': 'Payment history',
    '支払い履歴': 'Payment history',
    '決済': 'Billing',
    'ヘルプ': 'Help',
    'ご利用ガイド': 'User guide',
    'お問い合わせ': 'Contact us',
    '利用規約': 'Terms of Service',
    'ガイドライン': 'Guidelines',
    'pixivガイドライン': 'pixiv Guidelines',
    'プライバシーポリシー': 'Privacy Policy',
    '特定商取引法に基づく表記': 'Specified Commercial Transactions Act',
    '運営会社': 'Company',
    'サービス一覧': 'Services',

    // --- FANBOX Specific UI ---
    '投稿管理': 'Manage posts',
    'プラン管理': 'Manage plans',
    'クリエイター設定': 'Creator settings',
    'ファン一覧': 'Supporters',
    'おたより': 'Messages',
    '支援金管理/振込': 'Earnings & payouts',
    'FANBOXプリントとは': 'About FANBOX Print',
    'コンテンツ提供者申請': 'Apply as content provider',
    'クリエイター優待': 'Creator perks',
    '決済履歴': 'Payment history',
    'クリエイター・タグを検索': 'Search creators & tags',
    'ユーザーアイコン': 'User icon',
    '画像を削除する': 'Remove image',
    '閲覧設定': 'Viewing settings',
    'R-18コンテンツを表示する': 'Show R-18 content',
    'アプリケーション連携': 'Connected apps',
    '連携を解除': 'Disconnect',
    '連携する': 'Connect',
    'クリエイターのDiscordサーバーに参加できるようになります。詳細は':
      "You'll be able to join creators' Discord servers. See ",
    'Discord連携について': 'About Discord integration',
    'をご確認ください。': ' for details.',
    'サーバーに参加可能なクリエイターを見る': 'View creators with joinable servers',
    'ここにはあなたを支援するプランが表示されます。': 'Plans for supporting you will appear here.',
    'ここにはあなたを支援する': 'Plans for supporting you',
    'プランが表示されます。': 'will appear here.',
    'プランを追加する': 'Add a plan',
    'クリエイターページを見る': 'View creator page',
    '支援しているクリエイターはいません': 'You are not supporting any creators',
    'フォローしているクリエイターはいません': 'You are not following any creators',
    '記事を書く': 'Create post',
    '投稿を作成': 'Create post',
    '下書き': 'Drafts',
    '下書き保存': 'Save draft',
    '予約投稿': 'Schedule post',
    '公開中': 'Published',
    '非公開にする': 'Make private',
    '公開する': 'Publish',
    '支払い状況': 'Payment status',
    '決済完了': 'Paid',
    '決済失敗': 'Payment failed',
    '未決済': 'Unpaid',
    '次回更新日': 'Next renewal date',
    '初回支援日': 'First supported on',
    '最終決済日': 'Last payment date',
    'お支払い金額': 'Payment amount',
    '支援プラン': 'Support plan',
    '支援中のユーザー': 'Supporting users',
    'メールで受け取る': 'Receive via email',
    '新しい投稿': 'New posts',
    'クリエイターからのお知らせ': 'Creator announcements',
    'コメントの返信': 'Comment replies',
    'FANBOXからのお知らせ': 'FANBOX announcements',
    'pixivcobanで支払う': 'Pay with pixivcoban',
    'pixivcoban残高': 'pixivcoban balance',
    '別の支払い方法を選択': 'Choose another payment method',
    'このプランで支援する': 'Support with this plan',
    'プランを編集': 'Edit plan',
    'プランを削除': 'Delete plan',
    '月額料金': 'Monthly price',
    'プラン名': 'Plan name',
    'プランの説明': 'Plan description',
    'カバー画像': 'Cover image',
    '支援中のクリエイター': 'Supported creators',
    'フォロー中のクリエイター': 'Following creators',
    'クリエイターを探す': 'Find creators',
    'クリエイターになる': 'Become a creator',
    'クリエイター管理': 'Creator management',
    '支援管理': 'Manage support',
    '支援中のプラン': 'Active plans',
    '支援履歴': 'Support history',
    '支援する': 'Support',
    'FANBOXで支援する': 'Support on FANBOX',
    'BOOTHを見る': 'View on BOOTH',
    '支援中': 'Supporting',
    '支援を再開する': 'Resume support',
    '支援をやめる': 'Cancel support',
    '支援を停止する': 'Stop support',
    '支援をキャンセルする': 'Cancel support',
    '支援を開始する': 'Start supporting',
    '支援を完了する': 'Complete support',
    'このプランを支援する': 'Support this plan',
    'このクリエイターを支援する': 'Support this creator',
    'プラン': 'Plans',
    'プラン一覧': 'All plans',
    'プランを見る': 'View plans',
    'プランを変更': 'Change plan',
    'プランを変更する': 'Change plan',
    'プランの詳細': 'Plan details',
    'ショップ': 'Shop',
    'すべての投稿': 'All posts',
    '最新の投稿': 'Latest posts',
    '人気の投稿': 'Popular posts',
    'ピン留めされた投稿': 'Pinned post',
    '前の投稿': 'Previous post',
    '次の投稿': 'Next post',
    '全体公開': 'Public',
    '支援者限定': 'Supporters only',
    'プラン限定': 'Plan only',
    '限定公開': 'Limited',
    '投稿一覧': 'Posts',
    'プリント': 'Prints',
    'FANBOXプリント': 'FANBOX Print',
    'お支払い方法の選択': 'Select payment method',
    '支払い方法の選択': 'Select payment method',
    'お支払い方法の変更': 'Change payment method',
    '支払い方法の変更': 'Change payment method',
    'お支払い情報の確認': 'Confirm payment details',
    'クレジットカード': 'Credit card',
    'コンビニ決済': 'Convenience store',
    'コンビニ支払い': 'Convenience store',
    '残高': 'Balance',
    '現在の残高': 'Current balance',
    '残高が不足しています': 'Insufficient balance',
    '今月のお支払い': "This month's payment",
    '次回のお支払い': 'Next payment',
    '次回の決済日': 'Next billing date',
    '毎月自動更新': 'Renews automatically every month',
    'お支払いを確定する': 'Confirm payment',
    '確認画面へ進む': 'Proceed to confirmation',
    '次へ進む': 'Continue',
    '合計': 'Total',
    '合計金額': 'Total amount',
    '手数料': 'Fee',
    '月額': 'Monthly',
    '継続期間': 'Support duration',
    '支援者': 'Supporters',
    'ファンカード': 'Fan card',
    'ファンカードをみる': 'View fan card',
    'ファンカードを見る': 'View fan card',
    '通知': 'Notifications',
    'すべて既読にする': 'Mark all as read',
    '未読': 'Unread',
    '既読': 'Read',
    'R-18を表示': 'Show R-18',
    'R-18を非表示': 'Hide R-18',
    '年齢確認': 'Age verification',
    'はい、18歳以上です': 'Yes, I am 18 or older',
    'おすすめクリエイター': 'Recommended creators',
    'おすすめのクリエイター': 'Recommended creators',
    '支援中のクリエイターのみ表示': 'Show supported creators only',
    'フォロー中のクリエイターのみ表示': 'Show following creators only',
    '新着クリエイター': 'New creators',
    '最近チェックしたクリエイター': 'Recently viewed creators',
    '投稿はまだありません': 'No posts yet',
    'コメントはまだありません': 'No comments yet',
    '通知はありません': 'No notifications',

    // --- pixivcoban Core Financial Labels ---
    'マイコバン': 'My coban',
    'コバンをチャージ': 'Top up coban',
    'コバンをチャージする': 'Top up coban',
    'チャージ': 'Top up',
    'チャージする': 'Top up',
    'チャージ金額を選択': 'Select top-up amount',
    'チャージ金額': 'Top-up amount',
    'チャージを確定する': 'Confirm top-up',
    'チャージ完了': 'Top-up complete',
    'チャージ履歴': 'Top-up history',
    '利用履歴': 'Usage history',
    '取引履歴': 'Transaction history',
    '有償コバン': 'Paid coban',
    '無償コバン': 'Bonus coban',
    'ボーナスコバン': 'Bonus coban',
    '保有コバン': 'Coban balance',
    '保有残高': 'Current balance',
    '合計残高': 'Total balance',
    '利用可能残高': 'Available balance',
    '有効期限': 'Expiration date',
    '有効期限の確認': 'Check expiration dates',
    '有効期限が近いコバン': 'Expiring soon',
    'クレジットカードを登録': 'Register credit card',
    'クレジットカードを変更': 'Change credit card',
    'カード番号': 'Card number',
    'セキュリティコード': 'Security code',
    '名義人': 'Cardholder name',
    'カード名義': 'Cardholder name',
    '購入する': 'Purchase',
    '決済する': 'Pay',
    '利用規約に同意する': 'Agree to Terms of Service',
    'よくある質問': 'FAQ',
    '資金決済法に基づく表示': 'Notice based on Payment Services Act',
    'pixivcobanとは': 'About pixivcoban',
    'コバン残高': 'Coban balance',
  };

  // =========================================================================
  // 2. REGEX PATTERNS FOR DYNAMIC UI COUNTERS, DATES, PRICES & DIC LINKS
  // =========================================================================
  const MONTHS = [
    '', 'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const PATTERN_RULES = [
    // FANBOX plan notices, integrations & pricing
    [/^連携中[：:]\s*(.+)$/, 'Connected: $1'],
    [/^この投稿は(\d[\d,]*)円以上のプランで閲覧できます$/, 'This post is available for ¥$1+/month plans'],
    [/^(\d[\d,]*)円以上のプラン限定$/, '¥$1+/month plans only'],
    [/^(\d[\d,]*)円以上のプラン$/, '¥$1+/month plans'],
    [/^月額\s*(\d[\d,]*)円$/, '¥$1/month'],
    [/^(\d[\d,]*)円\s*\/\s*月$/, '¥$1/month'],
    [/^(\d[\d,]*)円\s*（税込）$/, '¥$1 (tax incl.)'],
    [/^(\d[\d,]*)円$/, '¥$1'],
    [/^(\d[\d,]*)コバン$/, '$1 coban'],
    [/^\+(\d[\d,]*)コバン$/, '+$1 coban'],
    [/^(\d[\d,]*)コバン\s*（(\d[\d,]*)円）$/, '$1 coban (¥$2)'],
    [/^ボーナス\s*\+(\d[\d,]*)コバン$/, 'Bonus +$1 coban'],

    // Upload / Submit Work patterns
    [/^タグ\s*（例[:：].*）$/, 'Tags (e.g., original, girl, traditional)'],
    [/^1枚(\d+MB)以内、最大(\d+)枚\s*（合計(\d+MB)以内まで）$/, 'Up to $1 per image, max $2 images ($3 total)'],
    [/^画像を複数アップロードする場合、最大(\d+)枚までアップロードできます$/, 'When uploading multiple images, up to $1 images can be uploaded.'],
    [/^(.+?)\s*-\s*自動で判定$/, (_, lang) => `${EXACT_DICT[lang] || lang} - Auto-detected`],
    [/^(\d{1,2})月(\d{1,2})日\s*まで$/, 'Until $1/$2'],

    // Pixiv Encyclopedia (dic.pixiv.net) patterns
    [/^pixivで「(.+)」のイラストを見る$/, 'View "$1" illustrations on pixiv'],
    [/^pixivで「(.+)」の小説を読む$/, 'Read "$1" novels on pixiv'],
    [/^pixivで「(.+)」のイラストを投稿する$/, 'Submit "$1" illustrations on pixiv'],
    [/^pixivで「(.+)」の小説を投稿する$/, 'Submit "$1" novels on pixiv'],
    [/^更新[：:]\s*(\d+)日前$/, 'Updated: $1d ago'],
    [/^更新[：:]\s*(\d+)時間前$/, 'Updated: $1h ago'],
    [/^更新[：:]\s*(\d+)分前$/, 'Updated: $1m ago'],

    // Announcements / system toast patterns
    [/^(.+)を改定しました$/, (_, subj) => `${EXACT_DICT[subj] || subj} updated`],

    // Profile age
    [/^(\d+)歳$/, '$1'],

    // Counts & stats
    [/^(\d[\d,]*)件のコメント$/, '$1 comments'],
    [/^(\d[\d,]*)件のいいね$/, '$1 likes'],
    [/^(\d[\d,]*)件の作品$/, '$1 works'],
    [/^(\d[\d,]*)件の投稿$/, '$1 posts'],
    [/^(\d[\d,]*)件の検索結果$/, '$1 results'],
    [/^全(\d[\d,]*)件$/, '$1 total'],
    [/^(\d[\d,]*)件$/, '$1 items'],
    [/^フォロー\s*(\d[\d,]*)$/, 'Following $1'],
    [/^フォロワー\s*(\d[\d,]*)$/, 'Followers $1'],
    [/^支援者\s*(\d[\d,]*)人$/, '$1 supporters'],
    [/^(\d[\d,]*)人が支援中$/, '$1 supporters'],
    [/^(\d[\d,]*)人がいいねしました$/, '$1 likes'],
    [/^他(\d[\d,]*)件$/, '+$1 more'],
    [/^すべて見る（(\d[\d,]*)）$/, 'See all ($1)'],
    [/^コメント（(\d[\d,]*)）$/, 'Comments ($1)'],
    [/^作品（(\d[\d,]*)）$/, 'Works ($1)'],
    [/^ブックマーク（(\d[\d,]*)）$/, 'Bookmarks ($1)'],

    // Relative times & dates (including Edit Profile year/month/day dropdowns)
    [/^たった今$/, 'Just now'],
    [/^(\d+)秒前$/, '$1s ago'],
    [/^(\d+)分前$/, '$1m ago'],
    [/^(\d+)時間前$/, '$1h ago'],
    [/^(\d+)日前$/, '$1d ago'],
    [/^(\d+)[かヶケ]月前$/, '$1mo ago'],
    [/^(\d+)年前$/, '$1y ago'],
    [/^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}:\d{2})$/, '$1-$2-$3 $4'],
    [/^(\d{4})年(\d{1,2})月(\d{1,2})日$/, '$1-$2-$3'],
    [/^(\d{4})年(\d{1,2})月$/, '$1-$2'],
    [/^(\d{1,2})月(\d{1,2})日$/, '$1/$2'],
    [/^(\d{4})年$/, '$1'],
    [/^(\d{1,2})月$/, (_, m) => MONTHS[Number(m)] || `${m}月`],
    [/^(\d{1,2})日$/, '$1'],
    [/^(\d+)[かヶケ]月継続中$/, 'Supporting for $1 mo'],
  ];

  // =========================================================================
  // 3. LOCALSTORAGE CACHE HELPERS
  // =========================================================================
  function loadCache(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || '{}') || {};
    } catch {
      return {};
    }
  }

  const saveTimers = new Map();
  function scheduleSaveCache(key, obj) {
    clearTimeout(saveTimers.get(key));
    saveTimers.set(
      key,
      setTimeout(() => {
        try {
          const keys = Object.keys(obj);
          if (keys.length > MAX_CACHE_ENTRIES) {
            const keep = keys.slice(keys.length - MAX_CACHE_ENTRIES);
            const trimmed = {};
            for (const k of keep) trimmed[k] = obj[k];
            for (const k of keys) delete obj[k];
            Object.assign(obj, trimmed);
          }
          localStorage.setItem(key, JSON.stringify(obj));
        } catch {
          // Ignore storage quota errors
        }
      }, 500)
    );
  }

  const mtCache = loadCache(MT_CACHE_KEY);
  const tagEnCache = IS_PIXIV ? loadCache(TAG_CACHE_KEY) : {};
  const tagDescCache = IS_PIXIV ? loadCache(TAG_DESC_CACHE_KEY) : {};

  // =========================================================================
  // 4. OFFICIAL PIXIV ENGLISH TAG TRANSLATIONS & ENCYCLOPEDIA DESCRIPTIONS
  // =========================================================================
  const fetchedRoutes = new Set();
  const fetchedTagDescs = new Set();

  function storeTagTranslation(tag, en) {
    if (!tag || !en || en === tag) return false;
    if (tagEnCache[tag] !== en) {
      tagEnCache[tag] = en;
      scheduleSaveCache(TAG_CACHE_KEY, tagEnCache);
      return true;
    }
    return false;
  }

  function extractTagFromHref(href) {
    if (!href) return null;
    const m = href.match(/\/tags\/([^/?#]+)/);
    if (!m) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return null;
    }
  }

  function applyEnglishTagAnnotations(root) {
    if (!IS_PIXIV || !enabled || !root) return;

    // 1. Annotate tag links (<a href="/tags/...">) whose visible text matches the tag
    const links =
      root.nodeType === Node.ELEMENT_NODE
        ? root.matches('a[href*="/tags/"]')
          ? [root]
          : Array.from(root.querySelectorAll('a[href*="/tags/"]'))
        : [];

    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      if (a.hasAttribute('data-px-en-tag')) continue;
      const tag = extractTagFromHref(a.getAttribute('href'));
      if (!tag) continue;
      const en = tagEnCache[tag];
      if (!en) continue;

      const visible = (a.textContent || '').trim();
      const bare = visible.replace(/^#/, '').trim();
      if (bare === tag && !visible.includes(en)) {
        a.setAttribute('data-px-en-tag', en);
      }
    }

    // 2. On tag pages (/tags/{tag}/...), annotate the main #tag heading & description
    const tagPageMatch = location.pathname.match(/^\/(?:en\/)?tags\/([^/?#]+)/);
    if (tagPageMatch) {
      let currentTag = null;
      try {
        currentTag = decodeURIComponent(tagPageMatch[1]);
      } catch {
        currentTag = null;
      }

      if (currentTag && tagEnCache[currentTag]) {
        const en = tagEnCache[currentTag];
        const candidates = document.querySelectorAll('h1, h2, h3, [role="heading"], main span, main div');
        for (let i = 0; i < candidates.length; i++) {
          const el = candidates[i];
          if (el.hasAttribute('data-px-en-tag-heading') || el.hasAttribute('data-px-en-tag')) continue;
          if (el.children.length > 2) continue;
          const visible = (el.textContent || '').trim();
          if (visible === '#' + currentTag) {
            el.setAttribute('data-px-en-tag-heading', en);
            break;
          }
        }
      }

      if (currentTag) {
        applyTagPageEncyclopediaSummary(currentTag);
      }
    }
  }

  function fetchOfficialEnglishTagsForCurrentRoute() {
    if (!IS_PIXIV || !enabled) return;

    const path = location.pathname;
    const search = location.search;

    // A) Artwork page: /artworks/{id}
    const illustMatch = path.match(/^\/(?:en\/)?artworks\/(\d+)/);
    if (illustMatch) {
      const key = 'illust:' + illustMatch[1];
      if (fetchedRoutes.has(key)) return;
      fetchedRoutes.add(key);

      fetch(`/ajax/illust/${illustMatch[1]}?lang=en`, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          const tags = json && json.body && json.body.tags && json.body.tags.tags;
          if (!Array.isArray(tags)) return;
          for (const item of tags) {
            if (item && item.tag && item.translation && item.translation.en) {
              storeTagTranslation(item.tag, item.translation.en);
            }
          }
          applyEnglishTagAnnotations(document.body);
        })
        .catch(() => {});
      return;
    }

    // B) Novel page: /novel/show.php?id={id}
    if (path.startsWith('/novel/show.php')) {
      const id = new URLSearchParams(search).get('id');
      if (id) {
        const key = 'novel:' + id;
        if (fetchedRoutes.has(key)) return;
        fetchedRoutes.add(key);

        fetch(`/ajax/novel/${id}?lang=en`, { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((json) => {
            const tags = json && json.body && json.body.tags && json.body.tags.tags;
            if (!Array.isArray(tags)) return;
            for (const item of tags) {
              if (item && item.tag && item.translation && item.translation.en) {
                storeTagTranslation(item.tag, item.translation.en);
              }
            }
            applyEnglishTagAnnotations(document.body);
          })
          .catch(() => {});
      }
      return;
    }

    // C) Tag search page: /tags/{tag}/...
    const tagMatch = path.match(/^\/(?:en\/)?tags\/([^/?#]+)/);
    if (tagMatch) {
      const encodedTag = tagMatch[1];
      let decodedTag = null;
      try {
        decodedTag = decodeURIComponent(encodedTag);
      } catch {
        decodedTag = null;
      }
      const key = 'tag:' + encodedTag;
      if (fetchedRoutes.has(key)) return;
      fetchedRoutes.add(key);

      // Uses Pixiv's own same-origin ?lang=en endpoint (no Cloudflare issues, does not alter account settings)
      fetch(`/ajax/search/top/${encodedTag}?lang=en`, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          const body = json && json.body;
          if (!body) return;

          if (body.tagTranslation && typeof body.tagTranslation === 'object') {
            for (const [jpTag, info] of Object.entries(body.tagTranslation)) {
              if (info && info.en) {
                storeTagTranslation(jpTag, info.en);
              }
            }
          }

          // If Pixiv's ?lang=en payload already includes an English pixpedia summary, cache it directly
          const pixpediaAbstract = body.pixpedia && body.pixpedia.abstract;
          if (decodedTag && typeof pixpediaAbstract === 'string' && pixpediaAbstract.trim() && !HAS_JAPANESE.test(pixpediaAbstract)) {
            tagDescCache[decodedTag] = pixpediaAbstract.trim();
            scheduleSaveCache(TAG_DESC_CACHE_KEY, tagDescCache);
          }

          applyEnglishTagAnnotations(document.body);
        })
        .catch(() => {});
    }
  }

  function applyTagPageEncyclopediaSummary(tag) {
    const dicLink = document.querySelector('a[href*="dic.pixiv.net/a/"]');
    if (!dicLink) return;

    // Locate the Japanese excerpt text node adjacent to the "View on pixiv Encyclopedia" link
    let excerptNode = null;
    const candidates = [dicLink.parentElement, dicLink.parentElement && dicLink.parentElement.parentElement];
    for (let c = 0; c < candidates.length && !excerptNode; c++) {
      const container = candidates[c];
      if (!container) continue;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let t;
      while ((t = walker.nextNode())) {
        if (dicLink.contains(t)) continue;
        const val = (t.nodeValue || '').trim();
        if (val.length >= 6 && HAS_JAPANESE.test(val) && !val.startsWith('#')) {
          excerptNode = t;
          break;
        }
      }
    }
    if (!excerptNode) return;

    if (tagDescCache[tag]) {
      originalTextMap.set(excerptNode, excerptNode.nodeValue);
      excerptNode.nodeValue = tagDescCache[tag] + ' ';
      return;
    }

    if (fetchedTagDescs.has(tag)) return;
    fetchedTagDescs.add(tag);

    const origExcerpt = excerptNode.nodeValue.trim();
    fetchGoogleTranslate(origExcerpt)
      .then((translated) => {
        if (!translated || !enabled || !excerptNode.isConnected) return;
        tagDescCache[tag] = translated;
        scheduleSaveCache(TAG_DESC_CACHE_KEY, tagDescCache);
        originalTextMap.set(excerptNode, excerptNode.nodeValue);
        excerptNode.nodeValue = translated + ' ';
      })
      .catch(() => {});
  }

  // =========================================================================
  // 5. PIXIV ENCYCLOPEDIA (dic.pixiv.net) AUTO-REDIRECT TO en-dic.pixiv.net
  // =========================================================================
  let dicRedirectCheckedUntil = 0;

  function findDicEnglishUrl() {
    const alt = document.querySelector('link[rel="alternate"][hreflang^="en"][href*="en-dic.pixiv.net"]');
    if (alt && alt.href) return alt.href;

    const link = document.querySelector('a[href*="en-dic.pixiv.net/"]');
    if (link && link.href) return link.href;

    return null;
  }

  function tryRedirectDicToEnglish() {
    if (!IS_DIC || !enabled || !dicAutoRedirect) return false;
    // Don't loop if the user intentionally clicked Japanese from en-dic.pixiv.net
    if (document.referrer && document.referrer.startsWith('https://en-dic.pixiv.net/')) {
      return false;
    }
    const enUrl = findDicEnglishUrl();
    if (enUrl) {
      location.replace(enUrl);
      return true;
    }
    return false;
  }

  // =========================================================================
  // 6. MACHINE TRANSLATION QUEUE (Coban, Account Portal, Settings, JP-only Dic)
  // =========================================================================
  const pendingTargets = new Map();
  const inFlight = new Set();
  const mtQueue = [];
  let activeRequests = 0;
  const MAX_CONCURRENCY = 3;

  function applyTranslationToTarget(target, translated) {
    if (!enabled) return;
    if (target.type === 'text') {
      if (!target.node.isConnected) return;
      const nextVal = target.lead + translated + target.trail;
      if (target.node.nodeValue !== nextVal) {
        target.node.nodeValue = nextVal;
      }
    } else if (target.type === 'attr') {
      if (!target.node.isConnected) return;
      if (target.node.getAttribute(target.attr) !== translated) {
        target.node.setAttribute(target.attr, translated);
      }
    }
  }

  function requestMachineTranslation(text, target) {
    if (mtCache[text]) {
      applyTranslationToTarget(target, mtCache[text]);
      return;
    }

    if (!pendingTargets.has(text)) {
      pendingTargets.set(text, new Set());
    }
    pendingTargets.get(text).add(target);

    if (!inFlight.has(text)) {
      inFlight.add(text);
      mtQueue.push(text);
      pumpQueue();
    }
  }

  function pumpQueue() {
    while (activeRequests < MAX_CONCURRENCY && mtQueue.length > 0) {
      const text = mtQueue.shift();
      activeRequests++;
      fetchGoogleTranslate(text)
        .then((translated) => {
          if (translated) {
            mtCache[text] = translated;
            scheduleSaveCache(MT_CACHE_KEY, mtCache);
            const targets = pendingTargets.get(text);
            if (targets) {
              for (const t of targets) {
                applyTranslationToTarget(t, translated);
              }
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          pendingTargets.delete(text);
          inFlight.delete(text);
          activeRequests--;
          if (mtQueue.length > 0) {
            setTimeout(pumpQueue, mtQueue.length > 15 ? 80 : 0);
          }
        });
    }
  }

  function fetchGoogleTranslate(jaText) {
    const prepared = jaText.replace(/コバン/g, 'coban');
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=en&dt=t&q=' +
      encodeURIComponent(prepared);

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 10000,
        onload(res) {
          if (res.status < 200 || res.status >= 300) {
            reject(new Error('HTTP ' + res.status));
            return;
          }
          try {
            const data = JSON.parse(res.responseText);
            if (Array.isArray(data) && Array.isArray(data[0])) {
              const out = data[0]
                .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
                .join('')
                .replace(/\bCoban\b/g, 'coban')
                .replace(/\bcoban\s*coban\b/gi, 'coban')
                .trim();
              resolve(out || null);
            } else {
              resolve(null);
            }
          } catch (err) {
            reject(err);
          }
        },
        onerror: reject,
        ontimeout: () => reject(new Error('timeout')),
      });
    });
  }

  // =========================================================================
  // 7. TRANSLATION LOOKUP & DOM TRAVERSAL
  // =========================================================================
  function translateStatic(trimmed) {
    if (Object.prototype.hasOwnProperty.call(EXACT_DICT, trimmed)) {
      return EXACT_DICT[trimmed];
    }
    for (let i = 0; i < PATTERN_RULES.length; i++) {
      const [regex, replacement] = PATTERN_RULES[i];
      if (regex.test(trimmed)) {
        return trimmed.replace(regex, replacement);
      }
    }
    return null;
  }

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'SVG', 'TITLE']);

  function isSkippableElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function processTextNode(node) {
    if (!enabled) return;
    const parent = node.parentElement;
    if (!parent || parent.tagName === 'TEXTAREA' || isSkippableElement(parent)) return;

    const raw = node.nodeValue;
    if (!raw || !HAS_JAPANESE.test(raw)) return;

    const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!match) return;
    const [, lead, trimmed, trail] = match;
    if (!trimmed) return;

    const staticHit = translateStatic(trimmed);
    if (staticHit !== null) {
      originalTextMap.set(node, raw);
      const nextVal = lead + staticHit + trail;
      if (node.nodeValue !== nextVal) {
        node.nodeValue = nextVal;
      }
      return;
    }

    if (isMachineTranslatePage() && trimmed.length <= 1000) {
      originalTextMap.set(node, raw);
      requestMachineTranslation(trimmed, {
        type: 'text',
        node,
        lead,
        trail,
      });
    }
  }

  const TRANSLATABLE_ATTRS = ['placeholder', 'aria-label', 'title'];

  function processElementAttrs(el) {
    if (!enabled || isSkippableElement(el)) return;

    for (let i = 0; i < TRANSLATABLE_ATTRS.length; i++) {
      const attr = TRANSLATABLE_ATTRS[i];
      const val = el.getAttribute(attr);
      if (!val || !HAS_JAPANESE.test(val)) continue;

      const trimmed = val.trim();
      const staticHit = translateStatic(trimmed);
      if (staticHit !== null) {
        saveOriginalAttr(el, attr, val);
        if (el.getAttribute(attr) !== staticHit) {
          el.setAttribute(attr, staticHit);
        }
        continue;
      }

      if (isMachineTranslatePage() && trimmed.length <= 300) {
        saveOriginalAttr(el, attr, val);
        requestMachineTranslation(trimmed, {
          type: 'attr',
          node: el,
          attr,
        });
      }
    }
  }

  function saveOriginalAttr(el, attr, val) {
    let map = originalAttrMap.get(el);
    if (!map) {
      map = {};
      originalAttrMap.set(el, map);
    }
    map[attr] = val;
  }

  function walkAndTranslate(root) {
    if (!enabled || !root) return;

    if (root.nodeType === Node.TEXT_NODE) {
      processTextNode(root);
      return;
    }

    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }

    if (root.nodeType === Node.ELEMENT_NODE) {
      if (isSkippableElement(root)) return;
      processElementAttrs(root);
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(n) {
          if (n.nodeType === Node.ELEMENT_NODE) {
            if (isSkippableElement(n)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    let current;
    while ((current = walker.nextNode())) {
      if (current.nodeType === Node.TEXT_NODE) {
        processTextNode(current);
      } else if (current.nodeType === Node.ELEMENT_NODE) {
        processElementAttrs(current);
      }
    }

    if (IS_PIXIV && root.nodeType === Node.ELEMENT_NODE) {
      applyEnglishTagAnnotations(root);
    }
  }

  function restoreOriginalJapanese(root) {
    if (!root) return;
    document.documentElement.classList.remove('px-ui-en-active');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let current;
    while ((current = walker.nextNode())) {
      if (current.nodeType === Node.TEXT_NODE && originalTextMap.has(current)) {
        current.nodeValue = originalTextMap.get(current);
      } else if (current.nodeType === Node.ELEMENT_NODE && originalAttrMap.has(current)) {
        const map = originalAttrMap.get(current);
        for (const [attr, orig] of Object.entries(map)) {
          current.setAttribute(attr, orig);
        }
      }
    }
  }

  // =========================================================================
  // 8. MUTATION OBSERVER & SPA ROUTE TRACKING
  // =========================================================================
  let lastUrl = location.href;
  let pendingNodes = new Set();
  let flushScheduled = false;

  function checkRouteChange() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      fetchOfficialEnglishTagsForCurrentRoute();
    }
  }

  function scheduleNode(node) {
    if (!enabled || !node) return;
    pendingNodes.add(node);
    if (!flushScheduled) {
      flushScheduled = true;
      requestAnimationFrame(() => {
        flushScheduled = false;
        if (IS_DIC && Date.now() < dicRedirectCheckedUntil && tryRedirectDicToEnglish()) {
          return;
        }
        checkRouteChange();
        const batch = pendingNodes;
        pendingNodes = new Set();
        for (const n of batch) {
          if (n.isConnected) {
            walkAndTranslate(n);
          }
        }
      });
    }
  }

  const observer = new MutationObserver((mutations) => {
    if (!enabled) return;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === 'characterData') {
        scheduleNode(m.target);
      } else if (m.type === 'childList') {
        for (let j = 0; j < m.addedNodes.length; j++) {
          scheduleNode(m.addedNodes[j]);
        }
      } else if (m.type === 'attributes') {
        scheduleNode(m.target);
      }
    }
  });

  function start() {
    if (!document.body) return;

    if (IS_DIC) {
      dicRedirectCheckedUntil = Date.now() + 5000;
      if (tryRedirectDicToEnglish()) return;

      // Give late-hydrated English link 1s to appear before starting fallback MT on JP-only dic articles
      setTimeout(() => {
        if (tryRedirectDicToEnglish()) return;
        dicMtReady = true;
        if (enabled && dicMtEnabled) {
          walkAndTranslate(document.body);
        }
      }, 1000);
    }

    injectTagStyles();

    if (enabled) {
      walkAndTranslate(document.body);
      fetchOfficialEnglishTagsForCurrentRoute();
    }

    window.addEventListener('popstate', checkRouteChange);

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  // =========================================================================
  // 9. USERSCRIPT MENU COMMANDS
  // =========================================================================
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Toggle UI Translation (JA ↔ EN)', () => {
      enabled = !enabled;
      localStorage.setItem(STORAGE_ENABLED_KEY, String(enabled));
      document.documentElement.classList.toggle('px-ui-en-active', enabled);
      if (enabled) {
        walkAndTranslate(document.body);
        fetchOfficialEnglishTagsForCurrentRoute();
      } else {
        restoreOriginalJapanese(document.body);
      }
    });

    if (IS_DIC) {
      GM_registerMenuCommand('Toggle Auto-Redirect dic.pixiv.net → English', () => {
        dicAutoRedirect = !dicAutoRedirect;
        localStorage.setItem(STORAGE_DIC_REDIRECT_KEY, String(dicAutoRedirect));
        alert(`Auto-redirect to en-dic.pixiv.net is now ${dicAutoRedirect ? 'ON' : 'OFF'}.`);
        if (dicAutoRedirect) tryRedirectDicToEnglish();
      });

      GM_registerMenuCommand('Toggle Machine Translation on JP-only dic.pixiv.net', () => {
        dicMtEnabled = !dicMtEnabled;
        localStorage.setItem(STORAGE_DIC_MT_KEY, String(dicMtEnabled));
        alert(`Machine translation for JP-only dic.pixiv.net pages is now ${dicMtEnabled ? 'ON' : 'OFF'}. Reload to apply.`);
      });
    }

    GM_registerMenuCommand('Clear Translation Caches', () => {
      localStorage.removeItem(MT_CACHE_KEY);
      localStorage.removeItem(TAG_CACHE_KEY);
      localStorage.removeItem(TAG_DESC_CACHE_KEY);
      alert('Translation caches cleared. Reload the page to refresh.');
    });
  }

  if (IS_PIXIV || IS_ACCOUNT_PORTAL || IS_DIC || IS_FANBOX || IS_COBAN) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }
})();
