// ==UserScript==
// @name         Cross-Site Redirect Protection
// @namespace    com.skula.wblock
// @version      0.1.5
// @description  Blocks unsolicited cross-site redirects on Safari 26.2+ while allowing normal clicks, same-site navigation, and per-site exceptions.
// @description:ar  يحظر عمليات إعادة التوجيه غير المرغوب فيها بين المواقع على Safari 26.2 والأحدث مع السماح بالنقرات العادية والتنقل داخل الموقع نفسه والاستثناءات الخاصة بكل موقع.
// @description:de  Blockiert unerwünschte websiteübergreifende Weiterleitungen ab Safari 26.2 und erlaubt gleichzeitig normale Klicks, Navigation innerhalb derselben Website sowie websitebezogene Ausnahmen.
// @description:el  Αποκλείει ανεπιθύμητες ανακατευθύνσεις μεταξύ ιστοτόπων στο Safari 26.2+ επιτρέποντας παράλληλα κανονικά κλικ, πλοήγηση στον ίδιο ιστότοπο και εξαιρέσεις ανά ιστότοπο.
// @description:es  Bloquea las redirecciones no solicitadas entre sitios en Safari 26.2+ permitiendo los clics normales, la navegación dentro del mismo sitio y las excepciones por sitio.
// @description:fa  تغییر مسیرهای ناخواسته بین وب‌سایت‌ها را در Safari 26.2 و بالاتر مسدود می‌کند و در عین حال کلیک‌های عادی، پیمایش در همان سایت و استثناهای هر سایت را مجاز می‌گذارد.
// @description:fr  Bloque les redirections intersites non sollicitées sur Safari 26.2+ tout en autorisant les clics normaux, la navigation sur le même site et les exceptions par site.
// @description:hu  Blokkolja a kéretlen webhelyek közötti átirányításokat a Safari 26.2+ verzióban, miközben engedélyezi a normál kattintásokat, az azonos webhelyen belüli navigációt és a webhelyenkénti kivételeket.
// @description:it  Blocca i reindirizzamenti cross-site indesiderati su Safari 26.2+ consentendo i clic normali, la navigazione sullo stesso sito e le eccezioni per singolo sito.
// @description:ja  Safari 26.2以降において、通常のクリック、同一サイト内のナビゲーション、およびサイトごとの例外を許可しつつ、迷惑なクロスサイトリダイレクトをブロックします。
// @description:ko  Safari 26.2 이상에서 일반 클릭, 동일 사이트 내 이동, 사이트별 예외를 허용하면서 원치 않는 교차 사이트 리디렉션을 차단합니다.
// @description:pl  Blokuje niechciane przekierowania między witrynami w Safari 26.2+, jednocześnie zezwalając na zwykłe kliknięcia, nawigację w obrębie tej samej witryny i wyjątki dla poszczególnych witryn.
// @description:pt-BR  Bloqueia redirecionamentos indesejados entre sites no Safari 26.2+, permitindo cliques normais, navegação no mesmo site e exceções por site.
// @description:ro  Blochează redirecționările nesolicitate între site-uri pe Safari 26.2+, permițând în același timp clicurile normale, navigarea pe același site și excepțiile pe site.
// @description:ru  Блокирует нежелательные межсайтовые перенаправления в Safari 26.2+, разрешая обычные клики, переходы внутри сайта и исключения для отдельных сайтов.
// @description:tr  Safari 26.2+ üzerinde normal tıklamalara, aynı site içi gezinmeye ve site bazlı istisnalara izin verirken istenmeyen siteler arası yönlendirmeleri engeller.
// @description:zh-Hans  在 Safari 26.2 及更高版本上拦截未经请求的跨站重定向，同时允许正常点击、同站导航以及按站点设置的例外。
// @description:zh-Hant  在 Safari 26.2 及以上版本上封鎖未經請求的跨站重新導向，同時允許正常點擊、同站導覽以及依網站設定的例外。
// @author       wBlock
// @homepageURL  https://github.com/0xCUB3/wBlock-userscripts
// @match        http://*/*
// @match        https://*/*
// @exclude      *://search.brave.com/go/*
// @exclude      *://www.bing.com/ck/a*
// @exclude      *://duckduckgo.com/l/*
// @exclude      *://*.duckduckgo.com/l/*
// @exclude      *://youtube.com/redirect*
// @exclude      *://*.youtube.com/redirect*
// @exclude      *://t.co/*
// @run-at       document-start
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/0xCUB3/wBlock-userscripts/main/packages/redirect-guard/dist/redirect-guard.user.js
// @updateURL    https://raw.githubusercontent.com/0xCUB3/wBlock-userscripts/main/packages/redirect-guard/dist/redirect-guard.meta.js
// ==/UserScript==
