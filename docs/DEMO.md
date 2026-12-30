# Guion de demostración (≈ 15 minutos)

Antes de empezar, dejá la demo en su estado inicial y levantá la app:

```bash
npm run demo:reset
```

```bash
npm run dev
```

Usá **dos ventanas**: una normal (paciente) y otra de incógnito (médico). La contraseña de todas las cuentas es `Demo1234!`.

---

## 1. El paciente y su información — Martín Demo

1. Ingresá con `martin@demo.local`.
2. **Inicio**: mostrá "Tu salud de un vistazo" (grupo sanguíneo 0+, alergia grave a la penicilina, enalapril y atorvastatina, hipertensión y dislipemia), los últimos estudios y que **ningún médico tiene acceso**.
3. **Mi salud**: antecedentes personales y familiares, cirugías, internaciones, vacunas y contactos de emergencia. Todo se agrega en tarjetas simples.
4. **Estudios** → **Subir estudio** → *Subir y analizar*: elegí `docs/samples/laboratorio_noviembre.pdf` (si no existe, corré `npm run demo:samples`).
5. **Revisión**: "Información detectada automáticamente. Revisala antes de confirmar." La app propone título (*Análisis de sangre completo*), fecha (05/11/2026), tipo, institución y profesional, y encontró **8 resultados**. El documento original está siempre a la vista. Tocá **Confirmar datos**.
6. Confirmá **Glucemia** individualmente. En **Vitamina D**, tocá *Editar*: se ve el nombre original del documento, que nunca se modifica. Después **Confirmar 7 resultados**. Cada valor muestra su procedencia ("Fuente… · Extraído automáticamente del texto del PDF · Confirmado por Martín Demo").
7. **Duplicado**: volvé a *Subir estudio* y elegí el mismo PDF → "Este archivo parece estar cargado anteriormente" con *Ver existente / Cargar igualmente / Cancelar*. Cancelá.
8. **Foto con OCR** (opcional): subí `docs/samples/laboratorio_foto.jpg`; en unos segundos aparecen 4 resultados leídos por reconocimiento de texto.
9. **Evolución** → *Glucemia*: 88 → 94 → 101 → 92 → 97 mg/dL (2023–2026). "Glucosa", "Glucemia" y "Glucemia en ayunas" se agrupan en un solo indicador. El 101 aparece como "Fuera del rango informado por el laboratorio", sin interpretaciones. Tocá un punto: abre el estudio de origen.
10. **Historial**: las tarjetas muestran "8 resultados" con *Ver resultados* y *Ver documento*, y el **Perfil lipídico** de abril aparece "por revisar".

## 2. El médico pide acceso — Dr. Juan Pérez

11. Martín → **Mis médicos** → **Generar código**. Remarcá que es de un solo uso y que vence en 60 minutos.
12. En la ventana de incógnito, ingresá con `juan.perez@demo.local` (Cardiología, verificado).
13. En **Solicitar acceso**, ingresá el código, el motivo "Control cardiológico" y, en *¿Qué necesitás ver?*, marcá Laboratorio, Cardiología y Medicación. Enviá.

## 3. El paciente decide

14. Martín → **Inicio**: aparece "Dr/a. Juan Pérez quiere ver tu información" → **Revisar solicitud**.
15. Dejá marcados sólo **Laboratorio, Cardiología y Medicación**. Remarcá que las categorías sensibles nunca vienen marcadas.
16. Duración: **7 días**. Marcá **Crear informes en mi historial** → **Autorizar acceso**.

## 4. El médico accede sólo a lo autorizado

17. Dr. Pérez → **Pacientes** → **Martín Demo**: ve la medicación y los estudios de Laboratorio y Cardiología. Con Laboratorio autorizado aparece **Evolución**: ve sólo los resultados **confirmados** por Martín (los del perfil lipídico pendiente no le llegan). La pantalla indica "No compartido: Datos generales, Alergias…" y la radiografía, la receta o la consulta clínica **no se reciben** del servidor.
18. Abrí **Análisis de sangre completo** → **Ver**: el PDF se abre con un enlace temporal y privado.
19. Volvé al paciente → **Crear informe** en Cardiología → guardá. Queda firmado con nombre y matrícula; si se corrige, se conserva la versión anterior.

## 5. Transparencia y control

20. Martín → **Actividad** (o *Configuración → Actividad*), filtro **Accesos de médicos**: "Dr/a. Juan Pérez visualizó «Análisis de sangre completo — 12 de oct de 2026»", "abrió el archivo…", "creó el informe…".
21. **Mis médicos** → **Revocar acceso** → confirmá en el diálogo.

## 6. Bloqueo inmediato

22. Dr. Pérez: recargá la página de Martín → **"No tenés un acceso vigente"**. Su enlace al archivo también deja de funcionar.
23. Martín → Actividad: "Revocaste el acceso…" y "Dr/a. Juan Pérez intentó acceder a tu información sin una autorización vigente. No se le mostró ningún dato."

---

## 7. Preguntale a tu historial (Fase 7)

24. Martín → **Preguntar**: tocá los ejemplos «¿Cuándo fue mi último análisis de sangre?» y «¿Cuáles fueron mis últimos valores de glucemia?». Cada respuesta muestra sus **fuentes** con *Ver estudio*.
25. Preguntá «¿Tengo diabetes?»: no diagnostica, y ofrece los valores de glucemia registrados con sus documentos.
26. Preguntá «¿Cuándo me vacuné contra la fiebre amarilla?»: «No encontré esa información en tu historial». No inventa.
27. **Buscar**: «estudios 2025», «laboratorio octubre», «atorvastatina».
28. **Preparar consulta** → Cardiología, últimos 2 años → **Generar resumen** → *Descargar PDF* / *Imprimir* / *Compartir*.
29. **Comparar estudios**: dos análisis lado a lado, sólo con parámetros equivalentes y sin interpretar los cambios.
30. Tocá la estrella en el electrocardiograma del **Historial**: aparece en **Destacados** y en el inicio.
31. **Médico con permisos parciales**: autorizá de nuevo al Dr. Pérez sólo con Laboratorio, Cardiología y Medicación. Él entra a Martín → **Consultar historial** y pregunta «Mostrame los últimos análisis» (responde) y «¿Qué antecedentes de salud mental tiene Martín?» → «No encontré esa información entre los datos que el paciente compartió con vos.» (Martín tiene una consulta de salud mental, pero no está autorizada). Si Martín revoca el acceso, la siguiente pregunta del médico se rechaza.

## 8. Un médico que no usa Vitalia (Fase 8)

32. Martín → **Mis médicos** → **Compartir con un profesional**. Marcá Laboratorio, Cardiología y Medicación (Salud mental viene desmarcada), duración **1 hora**, **Elegir mi PIN** (por ejemplo `482917`) → **Crear acceso temporal**. Aparecen el enlace, el QR y el PIN.
33. Abrí el enlace en otra ventana **sin iniciar sesión**: «Información compartida por Martín Demo», con el vencimiento. Ingresá un PIN incorrecto y después el correcto.
34. Mostrá que sólo se ven medicación, laboratorio y cardiología, sin menú de la app. Abrí un estudio y su documento.
35. Martín → **Accesos compartidos** → *Enlace y QR*: la actividad muestra la apertura, el estudio visto y el documento abierto. **Revocar** → en la otra ventana, recargá: «El paciente revocó este acceso», y el documento deja de abrirse.
36. **Emergencia**: elegí qué mostrar, confirmá el aviso y **Activá el QR**. Abrí su enlace sin sesión: sólo la ficha (nunca estudios ni documentos). **Regenerá** el QR: el anterior deja de funcionar.

## 9. Entre consultas (Fase 9)

37. Martín → **Medicación**: pestañas *Actual / Finalizada / Suspendida / Histórica*. Enalapril «10 mg · Cada 12 horas · 09:00 y 21:00», con su origen («Declarado por el paciente») y la receta de atorvastatina como documento fuente. **Agregar medicación** (nombre comercial, principio activo, dosis, unidad, horarios, motivo…). En una, *Registrar un cambio de estado* → Suspendido: sus recordatorios se apagan solos.
38. Entrá como Carla: el **Bisoprolol** figura «Indicado por un médico»; ella no lo puede editar ni borrar, sólo registrar que lo terminó.
39. **Recordatorios**: «Enalapril 10 mg — 09:00». Desactivalo y activalo con el interruptor. **Nuevo recordatorio** para un control o un estudio. Los textos recuerdan; nunca dicen «tomá otra dosis» ni «dejá de tomarlo».
40. **Agenda**: la consulta con clínica médica (con aviso el día anterior), el ecocardiograma y «Control cardiológico — En febrero de 2027». **Agregar** → Control → *Sólo el mes*. La app no recomienda cuándo controlarse.
41. **Mis mediciones**: registrá una glucemia o una presión («Ingresado manualmente por el paciente»). Probá 80/120: la valida. **Evolución → Glucemia**: laboratorio (●, línea continua) y manual (○, punteada) en el mismo gráfico pero diferenciados, y en tablas separadas. *Presión arterial* y *Peso* aparecen como indicadores «Manual».
42. **Importar estudios** → **Nueva importación**: arrastrá varios archivos de `docs/samples/` y uno que no sea PDF/imagen. «Subiendo 3 de 6…», luego «Procesando X de N» y al final «N procesados · N necesitan revisión · 1 falló». El archivo roto no frena a los demás. En el historial: «Importación dd/mm/aaaa — N documentos».
43. **Notificaciones** (campana): «Terminamos de procesar tu importación», «Dr. Pérez solicitó acceso…» (si pediste acceso con el código), vencimientos de accesos. **Configuración → Notificaciones**: categorías, aviso de vencimiento, email opcional (apagado por defecto, genérico y con tope diario).

## 10. Familia, procedencia y tus datos (Fase 10)

44. Martín → selector **«Estás viendo: Martín Demo ▼»** (arriba a la izquierda; en el celular, en el encabezado) → **Hijo Demo**. Aparece el banner violeta «Estás viendo el perfil de Hijo Demo…». Mi salud muestra **sólo** lo del hijo (Amoxicilina, asma, Salbutamol).
45. **Mi familia**: Hijo Demo con vínculo *Activo*; en «Responsables de Hijo Demo», **Paula Demo** *Pendiente de verificación*. Leé el recuadro «Cómo funciona» y la política de **mayoría de edad**.
46. **Protección entre pestañas**: con Hijo Demo activo, abrí *Agregar alergia* en Mi salud. En otra pestaña cambiá a Martín Demo. Volvé y guardá: «Cambiaste de perfil en otra pestaña…» y no se guarda nada.
47. Entrá como `admin@demo.local` → **Vínculos**: el pedido de Paula con la documentación declarada, **sin datos de salud** → *Verificar vínculo*. Como Paula → **Mi familia** → *Acepto la responsabilidad* → **Aceptar**: ahora Hijo Demo aparece en su selector, sólo con permiso de ver (no entra a «Mis médicos» del hijo).
48. **Instituciones** (administración): catálogo con hospital, laboratorio, centro de imágenes, clínica y farmacia demo.
49. Un estudio de Martín → tarjeta **Procedencia**: quién lo cargó, institución del catálogo, profesional con matrícula, extracción automática y quién confirmó los resultados.
50. **Importar estudios** → *Conectores* → **Laboratorio Demo (simulado)**: trae un perfil lipídico con sus resultados **pendientes de revisión**. Importarlo de nuevo no lo duplica.
51. **Configuración → Privacidad** → **Descargar ZIP** (originales, informes, datos, metadatos con hash, línea de tiempo, resumen PDF y FHIR), **PDF** o **JSON**. Con Hijo Demo activo descarga sólo lo del hijo.
52. **Eliminar mi cuenta** (con Carla): contraseña + «ELIMINAR» → 30 días de gracia, accesos de terceros cortados → **Cancelar la eliminación**. Martín no puede eliminar la suya mientras sea el único responsable activo de Hijo Demo.

## Extras (si hay tiempo)

- **Administración**: `admin@demo.local` → *Médicos* → aprobá o rechazá a la Dra. Laura Gómez (el rechazo exige un motivo). El administrador **no** puede ver información médica.
- **Seguridad**: *Configuración → Seguridad* → activá la verificación en dos pasos con una app de autenticación; cerrá sesiones en otros dispositivos.
- **Celular**: abrí la app en el teléfono (misma red, `http://IP-de-tu-PC:3000`) o en el modo responsive del navegador: barra inferior, filtros plegables, carga de estudios con la cámara.
- **Vencimiento**: al autorizar podés elegir *1 hora*; al vencer, el acceso se bloquea solo y queda en la actividad como "Venció el acceso de…".
