# Google Ads: conectar la cuenta de cada clínica

Growth lee de la cuenta de Google Ads de cada clínica lo que gastó en el mes y
las conversiones que cuenta Google. El código está en `server/utils/googleAds.ts`
y el botón en Ajustes › Integraciones. **El botón no aparece hasta hacer estos
pasos**, una sola vez, para toda la plataforma.

Desde el 9 de septiembre de 2026 Google no usa «developer tokens»: el permiso
lo tiene el proyecto de Google Cloud
([explicación de Google](https://developers.google.com/google-ads/api/docs/get-started/dev-token)).

1. **Proyecto.** En Google Cloud, en el proyecto de QuiroFlow, activa **Google Ads API**.
2. **Acceso Explorer.** En la página «Google Ads API Overview» de ese proyecto,
   «Apply for access». Google suele aprobarlo de forma automática. Sin él, solo
   se pueden leer cuentas de prueba y el panel dice que Google aún no ha
   autorizado a QuiroFlow. Permite 2.880 operaciones al día; una lectura es una.
3. **Pantalla de consentimiento.** En Google Auth Platform, añade el permiso
   `https://www.googleapis.com/auth/adwords` y publica la app («In production»).
   En modo de prueba, las conexiones caducan a los 7 días. Google pide verificar
   la app para este permiso; hasta entonces muestra un aviso de «app no
   verificada» y limita cuántas personas pueden conectar.
4. **Cliente OAuth.** Crea uno de tipo «Aplicación web» con la URI de redirección
   `https://app.quiroflow.com/api/google-ads/callback`.
5. **Producción.** Guarda el id y el secreto en el entorno de la app como
   `NUXT_GOOGLE_ADS_CLIENT_ID` y `NUXT_GOOGLE_ADS_CLIENT_SECRET`
   (ver `infra/docker/README.md`).

Con más clínicas, pide el acceso **Basic** (15.000 operaciones al día): exige
verificar antes la marca del proyecto.

## Qué hay que saber

- **Google no tiene un permiso de solo lectura para Ads.** QuiroFlow solo hace
  búsquedas, y la prueba `google-ads-connect.cy.ts` lo comprueba, pero la
  pantalla de Google dirá que puede gestionar las campañas.
- **Las conversiones son las de Google**, no las reservas de QuiroFlow. Por eso
  van en su propia columna.
- **La versión de la API caduca.** Usamos la v26, que Google retira en noviembre
  de 2027 (`VERSION` en `server/utils/googleAds.ts`).
