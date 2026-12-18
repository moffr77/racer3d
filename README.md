# RACER 3D

لعبة سباق 3D لأندرويد: Three.js جوّه WebView، من غير أي مفاتيح أو خدمات مدفوعة.

## التحميل
APK من صفحة الإصدارات: https://github.com/moffr77/racer3d/releases/latest

## الهيكل
- `src/` كود اللعبة (Three.js + esbuild): `main.js` الحلقة والفيزياء والواجهة، `track.js` الطريق والبيئة،
  `car.js` عربية اللاعب والعجل، `rivals.js` المنافسين، `city.js` المدينة، `levels.js` المراحل والتقدم،
  `audio.js` طبقة الصوت (WebAudio)، `index.html` الواجهة كلها.
- `src/assets.js`, `src/glbdata.js`, `src/sounds.js`, `src/car_pal.js`, `src/car_glb.js` ملفات بيانات
  مدمجة (data URIs): صور HDRI/أسفلت، موديلات GLB، الأصوات، وباليت العربية. مدمجة عشان اللعبة تشتغل
  أوفلاين من غير أي fetch. لو حبيت تغيّر أصل، أعِد توليد الملف المقابل بنفس الصيغة.
- `android/` مشروع APK بسيط: WebView واحدة بتحمّل `assets/index.html`.

## البناء
```bash
npm install                      # three@0.169.0 + esbuild + puppeteer-core (للاختبار)
npm run build                    # dist/bundle.js + dist/fallback.js + dist/index.html
bash build.sh                    # يبني APK موقّع في racer3d.apk
npm run test:digits              # يفتح كل شاشة ويتأكد إن مفيش أرقام هندية
```
`build.sh` بيحتاج `JAVA_HOME` لـJDK 17 و`ANDROID_HOME` فيه build-tools 34 وplatform 34،
و`RACER_KEYSTORE` + `RACER_KS_PASS` للتوقيع (المفتاح **مش** مرفوع على الريبو).

**رقم الإصدار مصدره واحد:** `android/AndroidManifest.xml` (`versionName` / `versionCode`).
`build.sh` بيقراه ويكتبه جوّه `assets/index.html` وقت البناء (`meta[name=app-version]` وشاشة
الإعدادات)، فمستحيل شاشة تقول إصدار غير اللي الـAPK متسطّب بيه. وبيحسب كمان توكن من هاش
`bundle.js` + `fallback.js` (`meta[name=cache-token]`) وبيضيفه على روابط السكربتات وقت التحميل
عبر http(s)، عشان نسخة قديمة متخزّنة في الكاش متتشغّلش مكان الجديدة. على `file://` داخل الـAPK
الروابط من غير التوكن عن قصد: استعلام على مسار file في WebView مش مضمون، وشاشة بيضاء على تليفون
أسوأ من كاش بيتحدّث في التشغيل اللي بعده.

## الوضع المبسّط
`src/fallback.js` نسخة Canvas 2D بتشتغل لو الجهاز مش بيدعم WebGL أو فقد الـcontext. بتقرا نفس
المراحل (`src/levels.js`) ونفس التقدّم المحفوظ، فمفيش نسخة تانية من اللعبة أقل.

## الأصول
- three.js (MIT) وesbuild (MIT).
- HDRI وأسفلت من Poly Haven (CC0).
- موديل عربية اللاعب من أمثلة three.js (MIT)، وموديلات المنافسين من Kenney Car Kit (CC0).
- كل الأصوات مولّدة محليًا بكود، مفيش أي ملف صوت خارجي.
التفاصيل الكاملة والتراخيص في `CREDITS.md`.
