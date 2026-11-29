# Yurucommu

English: [README.en.md](README.en.md)

Yurucommu は、各自が自分用にデプロイして使う、1人の所有者のための SNS ソフトウェアです。
フィード、ストーリー、プロフィール、コミュニティ、ダイレクトメッセージをまとめ、
ActivityPub（異なる SNS サーバー同士をつなぐ共通仕様）を通じて、ほかのサーバーの
ユーザーともやり取りできます。

1つのインスタンスの所有者は1人です。サブアカウントはその人の用途別プロフィールで、
他の人を共同所有者として登録する操作ではありません。通信相手やコミュニティの参加者は
インスタンスの所有者とは別です。認証・データ権限・初回導入の境界と残る検証条件は
[1人用の所有モデル](docs/product/single-owner.md)を参照してください。

このリポジトリには Web アプリとサーバー、ローカル開発用のモック API、
中立な[リソース契約](deploy/product-resources.json)、デプロイadapter、
`yurucommu.com` のサイトが入っています。

## 最短でローカル起動

[Bun](https://bun.sh/) を用意し、次の2コマンドを実行します。

```bash
bun install
bun run dev:mock
```

ブラウザで <http://localhost:5173> を開いてください。投稿、ストーリー、DM、
コミュニティ、通知などを、外部サーバーなしで試せます。モックのデータはメモリ上に
だけ保存され、プロセスを止めると消えます。

ログアウト状態から確認する場合は、次のように起動します。

```bash
YURUCOMMU_MOCK_AUTH=signed-out bun run dev:mock
```

既存の Yurucommu API に Web アプリだけをつなぐ場合は、接続先を指定して
`bun run dev` を使います。

```bash
YURUCOMMU_DEV_PROXY_TARGET=http://localhost:8787 bun run dev
```

## 主な機能

- フィードへの投稿、返信、リアクション、検索
- 画像や動画を使ったストーリー
- 公開範囲を選べるプロフィールとコミュニティ
- ユーザーやコミュニティとのダイレクトメッセージ
- アプリ内通知と、任意で有効にできるブラウザのプッシュ通知
- ActivityPub による、別の対応サーバーとのフォローや投稿配送

## どこで動かすか

| 目的                                  | 使うもの                                           | データの置き場所                    |
| ------------------------------------- | -------------------------------------------------- | ----------------------------------- |
| UI をすぐ試す                         | `bun run dev:mock`                                 | メモリ。終了時に消える              |
| Takoform Host で運用する              | [`deploy/takoform`](deploy/takoform/README.md)     | Takoserver が提供する独立リソース   |
| Takosumi から Cloudflare へ直接入れる | [`deploy/cloudflare`](deploy/cloudflare/README.md) | 利用者の D1、R2、Workers KV、Queues |
| Cloudflare で自分で運用する           | ルートの `main.tf` または `wrangler.jsonc`         | D1、R2、Workers KV、Queues          |

Yurucommu本体が所有するのは必要な役割と接続名です。Takosumiではトップレベルで
`Takoform`または`Cloudflare`のデプロイadapterを選び、その後に別の
`ProviderConnection`で接続先を選びます。現在、Takoformの接続先はTakoform Hostとしての
`Takoserver`、Cloudflareの接続先は利用者が接続したCloudflare accountです。
`Takoserver`はadapterの選択肢ではありません。`deploy/takoform`は同じ契約をTakoform Hostへ、
`deploy/cloudflare`とルートの`main.tf`はCloudflareへ写します。`deploy/cloudflare`は
Takosumi の Cloudflare 接続から直接インストールするための module で、Worker が自分の
D1 へスキーマを適用します。ルートの`main.tf`は公開済みの成果物を置く手動セルフホスト用で、
スキーマは運用者が管理します。

### Takosumi でインストール

Takosumi の「新しいアプリ」または `/install` 画面へ、次の Git URL だけを渡します。

```text
https://app.takosumi.com/install?git=https%3A%2F%2Fgithub.com%2Ftako0614%2Fyurucommu.git
```

Takosumi は同じ Git revision の OpenTofu tree を読み、実在する root module と
各 module が必要とする Provider を導出します。このリポジトリにはルート、
`deploy/cloudflare`、`deploy/takoform` の3候補があるため、インストール画面で実行先を
選びます。Cloudflare 接続で直接入れる場合は `deploy/cloudflare` を選びます
（[説明](deploy/cloudflare/README.md)）。追加の
source-options 文書はありません。必要な場合だけ ref、module path、サービス名を
調整します。

このリポジトリが宣言するインストール先は、[`.well-known/tcs.json`](.well-known/tcs.json)
の `modulePath` とサイトの install link が指す `deploy/takoform` です。ルートの
`main.tf` は Cloudflare へ直接置くための別 adapter で、Takoserver の install 先では
ありません。`deploy/takoform` は Takoform Provider `4.1.0` を固定するので、ホストは
その release が宣言する FormRef を宣言している必要があります。記録は
[`deploy/takoform/host-support-profile.json`](deploy/takoform/host-support-profile.json)
にあり、`bun run check` が module の pin、release identity、サイトの install ref を
その記録と突き合わせます。

一覧画面に Yurucommu が表示される Takosumi ホストでも、同じ Git URL と tree scanへ
進みます。一覧は見つけやすくする入口であり、別の配布物や module authority では
ありません。

インストール画面は、選んだ ref にある
[`/.well-known/takosumi.json`](.well-known/takosumi.json) を読みます。このファイルの
`install.modules` は、tree scanで実在が証明されたmoduleに入力欄、build、service、
interfaceの補助情報を足すだけで、候補の作成・順序・既定選択は行いません。クラウドの
認証情報、シークレット、公開 URL、データ移行、実行権限は Takosumi 側が管理します。

Takosumi の Cloudflare profile は Takosumi Accounts の OIDC を使います。
初回インストール画面では、sealed な保存経路を持たない初期パスワードと認証付き
Push gateway token は受け付けません。認証不要の Push gateway は URL を
指定できます。token が必要な gateway は、sealed install input が用意されるまで
手動セルフホストの運用範囲です。ブラウザの Web Push にはどちらも不要です。

1. Git URL を渡す
2. Takosumi がソース tree と manifest を同期し、作成するものを表示する
3. Plan で変更内容を確認する
4. Apply を実行する
5. Apps 画面から Yurucommu を開く

インストール後、`WorkerDeployment` の後に作られる `WorkerEndpoint`
が通常の `launch_url` Output を返します。リポジリの v2.4
[`interfaces`](.well-known/takosumi.json) 宣言がレビュー済みの
`interface.ui.surface@1` Interface に compile され、その `inputs.url` が
`launch_url` Output を明示的に参照します。Output だけでは Apps 画面用の surface
は作られず、誰が開けるかは別の binding 権限情報です。Cloudflare などのリソース ID
から URL を推測しません。

自動処理向けには、通常の OpenTofu Output として `launch_url` と `api_url` も
取得できます。Apps 画面にリンクが出ない場合は、Apply の成功、
`WorkerDeployment` と `WorkerEndpoint` の Ready、`launch_url`、インストールした
利用者の権限を確認してください。

管理用の定義が作るものと、ホスト側が用意するものは
[`deploy/takoform/README.md`](deploy/takoform/README.md) にまとめています。

### Cloudflare でセルフホスト

ルートの [`main.tf`](main.tf) は、Worker と必要な Cloudflare リソースをまとめて
作る OpenTofu モジュールです。

この互換ルートの `enable_cloudflare_resources` と
`enable_cloudflare_worker_script` は既定で `false` です。ルートを選ぶだけでは
Worker は作られません。Worker を管理しない場合、明示した `app_url` は既存
instance への参照として保持しますが、subdomain だけから `launch_url` や
`api_url` を推測しません。明示 URL もなければ両 Output は `null` です。
Worker を管理していても `enable_workers_dev_subdomain = false` の場合は、
明示 `app_url` なしに workers.dev の URL を推測しません。custom domain を参照する場合も
`app_url` を指定します。有効な URL を持つ既存構成の変更なし Plan では URL を引き続き返します。
これらの Output は設定上の URL であり、稼働や到達性の確認ではありません。

主な入力は次のとおりです。

- Cloudflare の account ID
- 公開する Worker 名と URL
- 64文字の16進数で表した暗号化キー
- 高エントロピーの session salt（機密入力 `session_hash_salt`）
- 初期パスワード、または OIDC の設定

秘密値はリポジトリや通常の環境変数設定へ書かず、OpenTofu の機密入力または
Cloudflare の Secret として渡してください。`tofu plan` でデータベース、ストレージ、
キュー、Worker、公開 URL を確認してから適用します。

`session_hash_salt` は Worker を公開する場合に必須で、値をそのまま
`YURUCOMMU_SESSION_HASH_SALT` Secret に渡します。新規環境では安全な場所で
`openssl rand -hex 32` などにより生成し、既存環境の更新では現在の値を保持して
ください。汎用 `env` の同名キーは拒否します。値の変更は既存 session の照合を
変え、再ログインが必要になり得ます。Takosumi の direct install へ渡す sealed
入力経路は未検証で、通常の入力欄に秘密値を書いて代用しません。

Worker は salt の未設定・空白値・公開された開発用 fallback を拒否します。
direct の code-only 更新も、現在配信中の Version に同名の `secret_text` binding
が一つあることを upload 前に要求します。binding の名前・型の確認だけでは、
実値やエントロピーは証明できません。公開済み v2.2.0 の導入契約には salt が
含まれていなかったため、既存環境で未設定なら、この code-only 更新では追加
できません。credential owner の別途レビュー済み手順で Secret を先に設定し、
その環境の password または OIDC による再認証を確認してください。既存 session
行を変換・削除して回避せず、暗号化キー・所有者・プロフィール・データを保持します。
新しい salt は更新後と code rollback 時にも同じ値を保持します。
ローカルの更新・復元検証と公開環境での custody 確認は別です。

root `main.tf` の機密入力 `auth_password_hash` は、正規の PBKDF2 hash または
bootstrap token を `AUTH_PASSWORD_HASH` Secret に渡します。非空値は OpenTofu が
受け取った文字列のまま渡し、空値・HCL または Core が空白だけと判定する値は省略します。
省略する場合は、完全な OIDC 設定が必要です。PBKDF2 hash の端に空白がある値は
plan で拒否します。hash が bootstrap token として扱われるのを防ぐため、
正規の空白なし hash を明示してください。

以前の adapter は端の空白を除いていました。既存の bootstrap 設定に端の空白が
ある場合、この変更を Apply すると資格情報が変わります。現在の資格情報を保持するなら、
以前の adapter が渡した空白なしの値を機密入力へ明示し、公開・ログ出力せずに確認して
ください。OpenTofu の文字列は NFC 正規化されるため、合成形式に依存する任意の
Unicode token の元バイト列保持は保証しません。新規 bootstrap token には安全に生成した
ASCII 値を使い、既存値がこの文字列経路で変わる場合は credential owner の手順で
対応してください。

[`wrangler.jsonc`](wrangler.jsonc) は、すでに用意した Cloudflare リソースへ Worker
を直接つなぐ場合の設定です。D1、R2、KV、2本の Queue の実在する ID や名前、
認証用 Secret を別途設定する必要があります。

コードの公開とデータベースの変更は別作業です。Worker を更新しても SQL
マイグレーションは自動では実行されません。既存データがある環境では、利用中の
マイグレーション履歴を確認し、バックアップと復旧方法を用意してから適用してください。

v2.4.0 は Core/API 4.1.13 と 35 件の SQL（最終ファイルは 0036）を使います。認証済みフォローの失敗も修正します。
旧リリースの 29 件から更新する場合は、書き込みを止めて閉鎖したバックアップを確保し、
0031–0036 を適用してから新しい Worker を起動します。旧 Worker に戻すだけでは
移行済みデータの復旧になりません。旧スキーマのバックアップと、移行後データの
復旧手順を分けて管理してください。既存インスタンスへのコード upload 前の読取り専用
チェックは必要なスキーマが不足していれば停止し、移行を代行しません。GitHub Release
の公開はインスタンスのデータベースを検査・変更する作業とは別です。

## データと実行環境

Yurucommu は、実行先が変わっても次の役割を必要とします。

| 役割                   | 保存するもの                                 | Cloudflare での対応                   |
| ---------------------- | -------------------------------------------- | ------------------------------------- |
| SQL データベース       | アカウント、投稿、フォロー、通知など         | D1                                    |
| オブジェクトストレージ | 投稿やストーリーの画像・動画                 | R2                                    |
| キー・バリューストア   | セッション、ログイン試行制限、レート制限など | Workers KV                            |
| 配送キュー             | ActivityPub などの非同期配送と再試行         | Queues と、失敗した処理の退避用 Queue |
| 定期実行               | 期限切れデータの整理                         | 1時間ごとの Cron Trigger              |
| HTTP サービス          | Web アプリと API                             | Worker                                |

データベースのスキーマは `@takosjp/yurucommu-core` が管理します。Takosumi の管理経路は
[`deploy/takoform/migrations/schema-bundle.json`](deploy/takoform/migrations/schema-bundle.json)
で、インストール済みかつロック済みの core パッケージから生成した SQL 本文と各ハッシュを
1つの自己完結したバンドルとして固定します。選択されたホストはデータベースリソースの
Apply中にスキーマを収束させ、完了するまでそのリソースをReadyにしません。
Cloudflare のセルフホストでは、運用者が同じマイグレーション履歴と復旧手順を管理します。

Web アプリは Solid と Vite で構築されています。サーバーの ActivityPub、認証、API、
データベース処理は `@takosjp/yurucommu-core`、型付きのクライアント呼び出しは
`@takosjp/yurucommu-api` を利用しています。

## 通知

アプリ内の通知一覧は追加設定なしで使えます。ブラウザを閉じている間にも通知を届ける
Web Push は任意です。利用者が設定画面で有効にするまで、ブラウザへ通知権限を要求しません。

ブラウザの Web Push に追加の設定は要りません。Yurucommu の Worker が標準の Web Push
（RFC 8291・RFC 8292）を自分で送ります。VAPID 鍵は `ENCRYPTION_KEY` から導出し、公開鍵は
`GET /api/notifications/pushers/config` の `web_push_instance_public_key` でブラウザへ渡します。
push gateway も手入力の公開鍵も使いません。`ENCRYPTION_KEY` を変えると VAPID 鍵も変わり、
有効にしてあった購読は新しい鍵で作り直されます。

プッシュ通知の本文には投稿や DM の内容を含めません。受信後は Yurucommu の通知画面を
開き、内容は認証済みの API から読み込みます。

push gateway は、ネイティブアプリの端末へ送る場合と、以前の版で gateway 経由に登録した
ブラウザの購読がまだ移っていない場合にだけ使います。Cloudflare の OpenTofu 経路では
次の項目で設定します。

| 入力                              | 用途                                    |
| --------------------------------- | --------------------------------------- |
| `notification_push_gateway_url`   | push gateway の HTTPS 通知送信先        |
| `notification_push_gateway_token` | 送信先が認証を求める場合だけ使う Secret |

以前の `notification_push_web_push_public_key` 入力は廃止しました（core 4.2.0 以降は
手入力の鍵を無視します）。

`deploy/takoform` はプッシュ通知の Secret を状態へ保存しません。Takosumi などの
管理ホストが push gateway を提供する場合は、URL と、必要な場合だけ token を
実行時設定として安全に渡します。

## 配布版公開後の source 追随

所有入口 `bun run deploy -- yurucommu-worker-release --execute` は、タグ、3 asset の
読戻しと native smoke が成功した後も、既存の `takos.deploy-result@v1` / `PUBLISHED`
を stdout に返します。その後、stderr の `yurucommu.release-source-followup@v1` が
ledger の新行と、正本 `site-src/index.html`・生成物 `site/index.html` の公式 install link の
ref をレビュー用に提示します。両 HTML の追随が必要で、生成物だけでは追随済みとしません。公開の証明や
適用権限ではなく、source や consumer pin を自動で書き換えるものではありません。

`sourceCommit` は追随案の local committed preimage、`published.commit` は公開済みの
commit です。各変更は exact preimage SHA-256 と append / ref replacement の値・件数を
持ちます。旧 ledger 行、TCS の module path、旧 integration pin は保持します。
既に追随済みなら `ALREADY_FOLLOWED` となり変更はありません。

source 読取り・整合・診断出力の失敗は `SOURCE_FOLLOWUP_UNAVAILABLE` として公開成功から
分離します。公開をやり直さず、通常の source review で追随します。local Git 読取りは
各1MiB、診断 JSON は32KiBまでです。stderr の同期 I/O は遅延・部分出力・喪失があり得て、
追随案の受領や source の統合を証明しません。実行可否は operator の判断です。

## 運用とトラブルシューティング

変更を送る前の確認は次の1コマンドです。

```bash
bun run check
```

このチェックはフォーマット、型、OpenTofu、テスト、Worker ビルドをまとめて実行します。
Worker だけを確認したい場合は `bun run build:worker` を使います。生成される
`dist/yurucommu-worker.js` は Git に追加しません。

追加のブラウザ検証は、完全チェックで生成した Worker とインストール済み Chrome を使います。

```bash
bun run smoke:release-browser -- dist/yurucommu-worker.js
```

Chrome の場所は `BROWSER_SMOKE_CHROME` で指定できます。自動取得や検証の省略はしません。
artifact・browser・update の native smoke は Node で Miniflare を動かすため、
`bun run check` にも Node 22 以上が必要です。CI は Node 24.21.0 を使用します。
Bun はインストール・型チェック・テスト・ビルドに使います。
CI でも `check` の後に必須実行します。使い捨てのローカル HTTP と native bindings 上で、
空 DB から1人の所有者として実画面でログインし、投稿・画像添付・生成ストーリー・
プロフィール画像を DB/R2/HTTP の保存内容と照合します。同じ所有者の用途別プロフィールへの
Follow も、検索画面の申請中/フォロー中と DB の状態を照合します。申請中の表示はその
検索画面内で保持し、画面を開き直した際の復元には共通 API の状態取得契約が必要です。
DM 送信は、送信前の通信失敗・保存後の応答喪失・サーバーの拒否を実画面と DB で
照合します。送信結果を確認できない場合は、再送による重複の可能性を表示します。
公開環境への自己導入、
OIDC・同時初回claim・外部通信・更新復旧の証拠は別途必要です。

動作中のサーバーは `GET /healthz` で確認できます。設定不足でも HTTP 200 と
`status: "degraded"` を返すことがあるため、`status` と `missingBindings` の両方を
確認してください。`GET /readyz` は、データベース、KV、公開 URL、暗号化キー、
認証方法がそろっていないと 503 を返します。`GET /.well-known/social-server` は
クライアント向けの機能情報を返します。

### 画面は開くが API が失敗する

ローカル開発なら `bun run dev:mock` を使うか、`YURUCOMMU_DEV_PROXY_TARGET` が実際の
API を指しているか確認します。既定の API 接続先は `http://localhost:8787` です。

### `healthz` に不足している接続が表示される

HTTP サービスに `DB`、`MEDIA`、`KV`、`DELIVERY_QUEUE`、`DELIVERY_DLQ` が接続されて
いるか確認します。Cloudflare では `wrangler.jsonc` の binding と実在するリソースの
ID・名前、Takosumi では Apply の実行結果と Resource の接続状態を確認します。

### ログインできない

パスワード認証なら `AUTH_PASSWORD_HASH`、どの構成でも `ENCRYPTION_KEY` が必要です。
OIDC を使う場合は issuer、client ID、callback URL、最初の owner にする subject が
同じ設定になっているか確認します。Secret の値そのものはログや Issue に貼らないで
ください。

### Apps 画面に Yurucommu が表示されない

Takosumi の Apply が成功していても、`WorkerEndpoint.url` 由来の
`launch_url`、v2.4 `interfaces` 宣言から compile された UI surface、開く
binding 権限のいずれかが未解決ならリンクは表示されません。クラウド
内部のリソース ID から URL を作らず、Endpoint Output と Interface を確認します。

### プッシュ通知が届かない

ブラウザ側で通知を有効にしたかを確認します。サーバー側は
`GET /api/notifications/pushers/config` の `web_push_instance_public_key` が空でなければ
有効で、空なら `ENCRYPTION_KEY` が渡っていません。Web Push には HTTPS が必要です。
ネイティブアプリへの通知は Gateway URL を、Gateway が認証を求める場合は Worker に
token が Secret として渡っているかも確認してください。

### 外部サーバーへの配送が進まない

配送 Queue を処理する Worker と、失敗した処理を退避する Queue を確認します。
失敗を手動で無限に再試行せず、対象の配送、最終エラー、再試行回数を確認してから
復旧してください。

リポジトリ管理者が既存の production Worker を更新するときは、唯一の入口である
次の command を使います。

```bash
YURUCOMMU_WORKER_DEPLOY_TARGET=/absolute/operator-private/production-target.json \
CLOUDFLARE_API_TOKEN='...' \
YURUCOMMU_E2E_PASSWORD='...' \
bun run deploy -- yurucommu-worker \
  --environment=production \
  --commit="$(git rev-parse HEAD)"
```

target descriptor は secret を含まない operator-private JSON です。production の
account、Worker、公開 route と、実際に upload する JSON/JSONC config の absolute path
と SHA-256 を一つに固定します。config は `name`、`account_id`、選択 bundle を指す
`main`、`compatibility_date`、必要なら既存値と一致する runtime flags / limits / usage
model だけを許し、vars、bindings、route、trigger、queue、migration、secret、asset など
authority を持つ key は拒否します。bindings などは active Version から strict inherit し、
upload 後の authoritative Version closure と predecessor に一致することを確認します。
次は shape の例であり、実値を repository へ追加してはいけません。descriptor と config は
mode `0700` の operator-private directory 内に mode `0600` の regular file として置き、
repository、Git common directory、linked worktree を含むすべての発見済み Git repository の外に置きます。
link やより広い権限は拒否されます。

```json
{
  "kind": "yurucommu.worker-deploy-target@v1",
  "environment": "production",
  "accountId": "00000000000000000000000000000000",
  "workerName": "yurucommu",
  "publicOrigin": "https://test.yurucommu.com",
  "route": {
    "kind": "custom-domain",
    "hostname": "test.yurucommu.com"
  },
  "config": {
    "path": "/absolute/operator-private/production.wrangler.jsonc",
    "sha256": "sha256:<64-lowercase-hex>"
  }
}
```

この surface は Cloudflare Version Upload API へ multipart POST を一回だけ送り、source
commit / bundle / config digest の annotation と、active Version の bindings、vars、
compatibility/runtime settings、limits などの非コード closure を authoritative readback
で照合してから、その Version だけを Cloudflare Deployments API で 100% へ deploy します。各
inherit binding には pre-upload の active Version ID を明示します。Version Detail の
`resources.script.etag` は不透明な変更検知値として扱い、upload bytes の SHA-256 とは
比較しません。upload 前に exact Version code の読取り能力を必須とし、upload 後、
Deployment promotion の直前、smoke 後に、その Version の raw module を時間・サイズを
制限して読みます。`cf-entrypoint` と唯一の ESM `worker.mjs` part を検査し、byte length と
SHA-256 が最初に読んだ bundle と一致しない場合は公開処理を止めます。
現在配信中の戻し先は Version 一覧ではなく pre-upload の active Deployment から読みます。
deploy 後は active Deployment、Version、hostname/service/environment を絞った custom domain の
bounded pagination と安定再読を確認して実 request smoke を実行し、
その後も route、active Deployment、Version metadata と code bytes を再読してからだけ
`PUBLISHED` を返します。smoke が
失敗しても Cloudflare には read と write をまたぐ CAS がないため自動 rollback はせず、観測した
active Deployment と正確な predecessor Version を `INDETERMINATE` と manual reversal の
対象として報告します。

Version 指定の `content/v2?version=UUID` と JSON text の metadata field は、固定した
公式 Wrangler 4.107.0 の実装に従います。公開 Content API 文書にはこの query の記載が
ないため、source・mock・CI の検証と、live API の互換性・既存 token の読取り権限は
別の証拠です。追加権限は付与せず、読取り不能・応答不正なら到達済みの phase で停止します。

upload 前には、現在配信中の predecessor Version が持つ具体的な D1 `DB` binding を
同じ target account で読み取り検査します。固定の D1 Query API SELECT で migration
0030 の `media_blob_deletion_jobs` の列・主キー・due index と、Core 4.1.12 が必要とする
0031–0036 の `yurucommu_migrations` 台帳・指定テーブル・列・索引・削除予約ガードを
確認します。修復後の通知 push テーブルに actor FK が残っている場合も拒否します。
DB が不明確、権限不足、応答不正、書き込みの報告、必要な構造の欠落なら
`PRE_UPLOAD_FAILURE` で止まり、Version upload と Deployment write は行いません。
既存の API token を使い、新たな権限は付与しません。この検査は指定した前提構造が
対象で、全スキーマ・履歴行の正しさや live の動作を保証するものではありません。
private config に DB を追加する必要はありません。

`wrangler deploy`、`wrangler triggers deploy`、D1 migration、secret 更新は実行しません。
route、cron/queue consumer、schema/data、secret の変更は別 surface / operator 手順です。
upload/deploy acknowledgement を失った場合は `INDETERMINATE` で停止し、自動 retry
しません。Cloudflare の active Deployment と Version を照合してから再開してください。
Version と Deployment の分離、active Deployment の応答 shape、multipart Version Upload と
Deployment API は
[Cloudflare の Versions / Deployments](https://developers.cloudflare.com/workers/versions-and-deployments/)、
[Version Upload API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/create/)、
[Deployments API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/deployments/)、
[D1 Query API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)、
を正本 (正とする情報) とします。
必要条件は `bun run deploy -- --contract` で副作用なしに確認できます。
Worker surface の実行環境には `git`、`bun`、`node`、`tofu` と、上記の operator-private env が必要です。

## リポジトリ内の案内

- [`src/`](src/) — Web アプリ
- [`scripts/dev-mock-server.ts`](scripts/dev-mock-server.ts) — ローカル用モック API
- [`scripts/build-yurucommu-worker.ts`](scripts/build-yurucommu-worker.ts) — Worker のビルド
- [`scripts/yurucommu-worker-entry.ts`](scripts/yurucommu-worker-entry.ts) — Worker の実行時 entry
- [`deploy/takoform/`](deploy/takoform/) — Takosumi などの管理ホスト向け定義
- [`deploy/cloudflare/`](deploy/cloudflare/) — Takosumi の Cloudflare 接続から直接入れる定義
- [`main.tf`](main.tf) — Cloudflare セルフホスト用 OpenTofu モジュール
- [`site/`](site/) — `yurucommu.com` の静的サイト、ヘルプ、仕様
- [`site/DEPLOY.md`](site/DEPLOY.md) — Web サイトを公開するときの手順
