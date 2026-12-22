# Usta — geliştirme oturumu · 22 Aralık 2026

## Kaldığımız yer

Ana dal `main`. Başlangıç `a8515dd` (2.3.0). Yalnızca bu çekirdeği geliştiriyoruz. Eski 3.0.0 dalından hiçbir şey taşınmayacak. Claude lider ve aktif geliştirici, Codex ile Antigravity (agy) bağımsız çalışanlar. Yeni zorunlu bağımlılık, varsayılan harcama sınırı veya harici veri aktarımı eklemiyoruz.

## Oturum günlüğü (UTC)

- 14:30 — Temiz main kontrol edildi. Sekiz başlık için öncelik sırası belirlendi. İlk hedef bağımlı işlerin doğru çıktıyı kullanması. Sonra görev seçimi, yerel geçmiş, bağlam tasarrufu, kurtarma, tasarım, sade kod ve karşılaştırmalı değerlendirme.
- 14:31 — Yerel Mac başlangıcı, Node 24 üzerinde 100 başarılı, 1 Windows testi atlandı. Uzak main aynı. Önceki [Actions çalışması](https://github.com/yakup-karatass/usta/actions/runs/51078542846) macOS Node 22 için çalıştırıcı bulamadı, GitHub kapasite uyarısı verdi. Diğer işletim sistemi işleri geçti.
- 14:33 — Teslim kontrolü eklendi. outputs ile yazan izole worktree, from ile başka araçtan salt okunur inceleme. Dosya içerikleri ve Git HEAD tekrar doğrulanıyor. 40/40 fanout testi geçti. Bu kontrol uygulamanın iş gereksinimlerini kanıtlamaz, lider kabul testlerini ayrıca çalıştırmalı.
- 14:34 — Otomatik tekrar yerine açık --reuse seçimi eklendi. Yalnızca bağımsız, çıktıları belirtilmiş ve aynı proje revizyonunda doğrulanmış iş yeniden kullanılabiliyor. Plan, brief, dosya veya HEAD değişmişse yeni çalışan başlamadan reddediliyor. 43/43 görev testi geçti.
- 14:35 — Görev seçimi ve geçmiş ayrıldı. preflight.mjs --route ui --units 3 --json bir öneri üretir, ücretli görev başlatmaz. --codex-model ve --agy-model açıkça verilirse aynı kategori ve erişimde model başına en az 3 doğrulanmış örnek aranır. 57 başarılı test ve 1 Windows atlaması.
- 14:36 — preflight gerçek Mac ortamında Claude lider, Codex + agy önerdi. Modellerin yerel katalog dosyası yok, isim uydurulmuyor. report.mjs --compact <log> özeti eklendi. 10/10 rapor testi geçti, orijinal log aynen kalıyor.
- 14:37 — ui-check.mjs isteğe bağlı yerel Playwright kullanıyor. evals/ui.mjs --chrome sağlıklı ve kusurlu örnekleri 390 ve 1440 px genişlikte test etti. Küçük ekranda 498 px taşma, iki ekranda devre dışı düğme ve eksik alt algılandı. Tıklama sayısı 0. Test resimleri .usta/ui altında yerel.
- 14:42 — Canlı rezervasyon pilotu tamamlandı. Claude tek başına 55/55, ekip ilk seferde agy Bash reddi nedeniyle eksik. Komut iznini genişletmeden aynı agy oturumuna devam edildi, Codex sonucu --reuse slots ile tekrar kullanılabildi. Ekip entegrasyonu 55/55. Node 18/22/24 aynı iki çıktıyı doğruladı. Tek pilot genel verim kanıtı değil.
- 14:42 — Aynı görev kimliğini koruyan running.json, devam eden görevi geçmişten çıkarma ve olumsuz durum ifadeleri eklendi. 120 başarılı test, 1 atlama. Gerçek test logunda olumlu test adlarını filtreleme iyileştirildi. 10.145 baytlık test logu 227 baytlık özete indi. Bu bir token oranı değildir.
- 14:43 — 2.4.0 ilk kontrol noktası. Mac Node 24 üzerinde 121 geçti, bir platform testi atlandı. Devam ederken önce git status -sb, git pull --ff-only origin main ve npm test. Sonra evals/README.md içindeki pilotu oku. Uygulama çekirdeği skills/usta/scripts, kullanım kuralları skills/usta/SKILL.md ve references/playbooks.md içinde.
