# RACER 3D

لعبة سباق 3D لأندرويد: Three.js جوّه WebView، من غير أي مفاتيح أو خدمات مدفوعة.

## التحميل
APK من صفحة الإصدارات: https://github.com/moffr77/racer3d/releases/latest

## الهيكل
- `src/` كود اللعبة (Three.js + esbuild): `main.js` الحلقة والفيزياء والواجهة، `track.js` الطريق والبيئة،
  `car.js` عربية اللاعب والعجل، `rivals.js` المنافسين، `city.js` المدينة، `levels.js` المراحل والتقدم،
  `audio.js` طبقة الصوت (WebAudio)، `index.html` الواجهة كلها.
- `src/assets.js`, `src/glbdata.js`, `src/sounds.js`, `src/car_pal.js` ملفات بيانات مولّدة (data URIs).
  مش لازم تتعدّل بالإيد — بيتولّدوا من `tools/make-data.js` (شوف تحت).
- `android/` مشروع APK بسيط: WebView واحدة بتحمّل `assets/index.html`.

## البناء
```bash
npm install                      # three@0.169.0 + esbuild
./build.sh                       # يبني dist/ ثم APK موقّع في racer3d.apk
```
`build.sh` بيحتاج `JAVA_HOME` لـJDK 17 و`ANDROID_HOME` فيه build-tools 34 وplatform 34،
و`RACER_KEYSTORE` + `RACER_KS_PASS` للتوقيع (المفتاح **مش** مرفوع على الريبو).

## الأصول
- three.js (MIT) وesbuild (MIT).
- HDRI وأسفلت من Poly Haven (CC0).
- موديل عربية اللاعب من أمثلة three.js (MIT)، وموديلات المنافسين من Kenney Car Kit (CC0).
- كل الأصوات مولّدة محليًا بكود، مفيش أي ملف صوت خارجي.
التفاصيل الكاملة والتراخيص في `CREDITS.md`.
