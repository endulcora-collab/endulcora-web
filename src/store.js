const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const { DATA_DIR, UPLOAD_DIR } = require('./config');
const { generarCaratulaPDF } = require('./caratula');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

if (!process.env.DATABASE_URL) {
  throw new Error(
    '[store] Falta la variable DATABASE_URL. Agrega el plugin de PostgreSQL en Railway (New > Database > PostgreSQL); Railway crea esta variable automaticamente.'
  );
}

const TEXTO_APARTADO_NO_REEMBOLSABLE = 'El apartado para reservar tu lugar en un taller presencial NO es reembolsable. Si no puedes asistir, avísanos y lo vemos contigo.';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const DEFAULT_CONTENT = {
  hero_badge: 'Ciudad de México · Desde 2024',
  hero_titulo_1: 'Aprende la técnica.',
  hero_titulo_2: 'Cobra lo que vale.',
  hero_parrafo:
    'Manuales técnicos, hojas de costeo listas para usar, aplicaciones de bolsillo y talleres en vivo para reposteros, banqueteros y emprendedores que quieren cocinar bien y vender con margen real.',
  hero_cta_primario: 'Ir a la tienda',
  hero_cta_secundario: 'Ver cursos y talleres',
  hero_stat1_valor: '137',
  hero_stat1_etiqueta: 'Páginas de manual',
  hero_stat2_valor: '50',
  hero_stat2_etiqueta: 'Fórmulas costeadas',
  hero_stat3_valor: '2',
  hero_stat3_etiqueta: 'Modelo de negocio',
  hero_caption: 'se enciende, se derrite, se come',
  hero_caption_sub: 'Receta 01 · Sección gourmet',
  chef_imagen: '',
  asistente_icono: '',
  leadmagnet_titulo: 'Tu receta gratis',
  leadmagnet_descripcion: 'Suscríbete al correo de Endulcora y te mandamos una receta de regalo, más tips y ofertas de vez en cuando.',
  leadmagnet_pdf_url: '',
  leadmagnet_pdf_nombre: '',
  chef_badge: 'Fundador de Endulcora',
  chef_nombre: 'Chef Luis Alfonso Jiménez Cárdenas',
  chef_bio:
    'Formado en cocina profesional y especializado en repostería técnica, Luis Alfonso creó Endulcora para enseñar recetas de estudio con el mismo rigor con el que se costean: al gramo, con margen real y listas para vender. Cada manual y cada clase en vivo nacen de su cocina en Ciudad de México.',
  clase_titulo: 'Vela de mantequilla\ntrufada, paso a paso',
  clase_descripcion:
    'Dos horas por videollamada con el Chef Luis Alfonso: temperatura de la mezcla, montaje del pabilo, desmolde y costeo en vivo de la pieza que armes. Queda grabada.',
  clase_mostrar: 'false',
  clase_dia_semana: '4',
  clase_hora: '19:00',
  // Para transmisiones de fecha suelta (Endulcora en vivo): si se llena,
  // reemplaza el calculo del dia de la semana de arriba.
  clase_fecha_especifica: '',
  clase_cupos_totales: '25',
  clase_cupos_apartados: '0',
  clase_info: '',
  clase_url: '',
  // ID del video de YouTube (transmision en vivo, no listada) para
  // reproducirlo embebido dentro de la pagina en vez de mandar a YouTube o
  // StreamYard. Si esta vacio, se usa clase_url como enlace externo (modo
  // anterior).
  clase_youtube_id: '',
  // Cobro por acceso a la clase en vivo (aparte, no confundir con la
  // membresia): apagado por defecto para que las clases sigan siendo
  // gratis hasta que el admin decida cobrar una en especifico.
  clase_cobro_activo: 'false',
  clase_precio_normal: '300',
  clase_precio_miembro: '150',
  // Recetario de regalo de esta clase (PDF): se entrega a quien tiene
  // acceso a la clase, sea porque es gratis o porque ya pago — misma regla
  // que el link para entrar, nunca se manda por separado.
  clase_recetario_url: '',
  clase_recetario_nombre: '',
  // ---- Clase gratis en sala (p.ej. Pan de Muerto): registro en el sitio +
  // oferta del día. Independiente de la "clase en vivo" (esa es online).
  clasegratis_activo: 'false',
  clasegratis_titulo: 'Clase gratis: Pan de Muerto',
  clasegratis_descripcion: '',
  clasegratis_fecha: '',
  // Horarios separados por coma, ej: "11:00 am, 1:00 pm, 4:00 pm". Siempre
  // estan abiertos, sin tope de cupo.
  clasegratis_horarios: '',
  // Direccion de la sede, para el correo de confirmacion de registro.
  clasegratis_ubicacion: 'Endulcora Nativitas — Av. Antonio Rodríguez 34, Col. San Simón Ticumac, Benito Juárez, CDMX (metro Portales o Nativitas)',
  // Link de invitacion al grupo de WhatsApp de la clase gratis (ej. de
  // https://chat.whatsapp.com/...). Se muestra en el correo de confirmacion
  // y en la pantalla de "ya quedaste registrado". Distinto del WhatsApp
  // general del sitio.
  clasegratis_whatsapp_grupo: 'https://chat.whatsapp.com/Fk4F3fomJpj1nl0h8IWNHq',
  // Fecha limite (AAAA-MM-DD) sugerida en el correo para contestar si se va
  // a asistir (ver responderClaseGratis) -- el aforo real se decide por
  // orden de llegada de quien contesta "Sí" primero, no por esta fecha.
  clasegratis_confirmacion_limite: '2026-10-24',
  // ---- Acceso anticipado de la master class (ver src/accesoAnticipado.js) ----
  // Ya no hay ficha gratis: la ficha presencial se obtiene pagando el
  // acceso anticipado. Mientras haya fichas en el horario incluye ficha,
  // coffee break, recetario y 1 mes de membresia; cuando se llenan, el
  // mismo precio da recetario + mes de membresia (clase en linea).
  clasegratis_cupo_horario: '40',
  // Tope de REGISTROS (no de fichas) que puede tener un horario de la clase
  // gratis antes de que el formulario publico deje de ofrecerlo. Es un
  // concepto distinto a clasegratis_cupo_horario (ese es el tope, mas chico,
  // de fichas presenciales del acceso anticipado).
  clasegratis_cupo_registro_horario: '400',
  // ---- Correos automaticos de la masterclass (src/correosMasterclass.js) ----
  // Arte cuadrado (imagen) que va arriba de todos sus correos.
  clasegratis_arte: '',
  // Link para entrar a la clase en linea (correo "Empezamos en 1 hora").
  clasegratis_link_clase: '',
  // Link de la grabacion (correo "Tu grabacion..."); ese correo espera a que
  // se ponga aqui.
  clasegratis_link_grabacion: '',
  // Duracion de cada horario, en horas (el correo de la grabacion sale 2
  // horas despues de que termina el horario de cada persona).
  clasegratis_duracion_horas: '2',
  // Taller con precio especial para quienes estuvieron en la masterclass (la
  // venta es en sucursal) y sus fechas en cada sucursal, en texto.
  clasegratis_taller_oferta: '',
  clasegratis_taller_fechas_nativitas: '',
  clasegratis_taller_fechas_division: '',
  // Interruptor de los correos 2 a 6, y fecha (AAAA-MM-DD) a partir de la
  // cual aplican: no se mandan a masterclasses anteriores a la publicacion.
  masterclass_correos_activo: 'true',
  masterclass_correos_desde: '',
  // Envios manuales desde /admin (correo 7 y 8): fecha de la masterclass a
  // la que se mandan. Sin estas claves updateContent las ignoraba.
  masterclass_correo7_fecha: '',
  masterclass_correo8_fecha: '',
  masterclass_correo8_publico: '',
  clasegratis_acceso_precio: '100',
  // Fecha y hora (AAAA-MM-DDTHH:MM, hora de CDMX) en que se cierra la venta
  // del acceso anticipado. Vacio = abierto hasta el dia de la clase.
  clasegratis_acceso_cierre: '',
  // Recetario de la master class (PDF): se manda adjunto a quien paga su
  // acceso anticipado y queda guardado en su cuenta.
  clasegratis_recetario_url: '',
  clasegratis_recetario_incluido_puesto: '',
  clasegratis_recetario_nombre: '',
  // ---- Promocion "El Buen Fin llego antes" (/buen-fin, ver src/promoBuenFin.js) ----
  // Pagina exclusiva para la comunidad: 1 eBook por precio_uno o 4 por
  // precio_paquete. Se apaga sola en buenfin_fin (hora CDMX, AAAA-MM-DDTHH:MM);
  // para extenderla (p. ej. a diciembre) basta con mover esa fecha.
  // ---- Elige tus eBooks (/elige-tus-ebooks, ver src/eligeEbooks.js) ----
  // 1 eBook por elige_precio_uno, cada elige_tamano_paquete por
  // elige_precio_paquete. Promo expres: correo a quien no termino de pagar,
  // con precio expres por 24 h.
  elige_activo: 'true',
  elige_precio_uno: '150',
  elige_precio_paquete: '500',
  elige_tamano_paquete: '5',
  elige_express_activo: 'true',
  elige_express_precio_uno: '120',
  elige_express_precio_paquete: '450',
  elige_express_horas_espera: '1',
  // Opiniones de compradores en /elige-tus-ebooks: una por renglon,
  // "Nombre | texto" (Manuel, 12 dic 2026). Vacio = no se muestra la seccion.
  elige_opiniones: '',
  // Paquetes armados por tema: JSON [{ nombre, slugs: [...], hasta }]. Cada
  // paquete de 5 cuesta lo mismo que 5 por $500.
  elige_paquetes: JSON.stringify([{ nombre: 'Paquete Navidad', texto: 'Los 5 eBooks para vender en temporada navideña.', slugs: ['postres-navidenos', 'galletas-decoradas', 'bomboneria', 'galleteria-fina', 'pays-y-tartas'], hasta: '2027-01-06T23:59:00-06:00' }]),
  elige_express_horas_vigencia: '24',
  buenfin_activo: 'true',
  // Recordatorios automaticos (quedan 3 dias, ultimo dia) y "Tus eBooks te
  // esperan" para pagos a medias (ver src/recordatoriosBuenFin.js).
  buenfin_recordatorios_activo: 'true',
  // Correo 11 del plan: gracias, reseña y ebook el dia despues del taller.
  taller_gracias_activo: 'true',
  // Correo 13 del plan: boletin semanal de los lunes (src/boletinSemanal.js).
  // Destacado y eBook vacios = se eligen solos; pausado = fecha (AAAA-MM-DD)
  // del lunes que no se manda.
  boletin_activo: 'true',
  boletin_taller_destacado: '',
  boletin_ebook_id: '',
  boletin_pausado_lunes: '',
  // Avisos a quien aparto lugar en un taller y no termino de pagar
  // (src/recuperarPagosTaller.js).
  recuperacion_taller_activa: 'true',
  buenfin_inicio: '',
  buenfin_fin: '2026-11-30T23:59',
  buenfin_precio_uno: '100',
  buenfin_precio_paquete: '200',
  // Link de invitacion al grupo de WhatsApp "Comunidad Endulcora". Se usa
  // en varios lados: paso obligatorio para ver la clase en vivo sin pagar
  // ni ser miembro (ver registrosVideoEnVivo / POST
  // /api/clase-en-vivo/registro y /confirmar-comunidad), e invitacion
  // opcional en el registro de clase gratis y de talleres.
  // Comunidad de avisos de WhatsApp: va en el pie de los correos del plan
  // de ventas (junto con el WhatsApp de dudas).
  comunidad_avisos_link: 'https://chat.whatsapp.com/Fk4F3fomJpj1nl0h8IWNHq',
  comunidad_whatsapp_link: 'https://chat.whatsapp.com/Fk4F3fomJpj1nl0h8IWNHq',
  // Precio/anticipo/cupo con los que se da de alta un taller nuevo cuando
  // se importa de un jalon (a mano desde /admin o solo desde el calendario
  // fisico en Google Sheets, ver src/syncCalendarioTalleres.js) — todos los
  // talleres cuestan lo mismo segun el dueño del sitio. Un taller ya
  // existente nunca se toca aunque esto cambie despues.
  taller_precio_default: '1149',
  taller_anticipo_default: '400',
  taller_cupo_default: '20',
  // Beneficio del Club Endulcora (Manuel, 16 nov 2026): los miembros con
  // membresia activa pagan este precio en hasta N talleres presenciales al
  // mes (mes de la fecha del taller), sujeto a disponibilidad.
  taller_precio_miembro: '600',
  taller_miembro_talleres_mes: '2',
  footer_descripcion:
    'Publicaciones y talleres para quien cocina con oficio y quiere vivir de eso. Ciudad de México, México.',
  whatsapp_numero: '5575933916',
  legal_privacidad:
    'Endulcora · Estudio Gastronómico, con domicilio en Ciudad de México, es responsable del tratamiento de tus datos personales.\n\nQué recabamos. Nombre, correo electrónico y teléfono, y los datos de facturación cuando los solicitas.\n\nPara qué. Entregar tus compras digitales, darte acceso a tus cursos, emitir comprobantes y avisarte de nuevas publicaciones. No vendemos ni compartimos tus datos con terceros ajenos a estos fines.\n\nCon quién los compartimos. Endulcora forma parte del grupo de marcas acompañadas por Levent (junto con Crenef, Instituto Justo, Silman y futuros proyectos del grupo). Tus datos de contacto y de compra pueden compartirse entre estas marcas únicamente para campañas de mercadotecnia, publicidad (como Meta Ads y Google Ads) y análisis interno de mercado — nunca se venden ni se comparten con nadie fuera de este grupo.\n\nTus derechos ARCO. Puedes acceder, rectificar, cancelar u oponerte al uso de tus datos —incluido oponerte específicamente a que se compartan con las demás marcas del grupo— escribiendo a nuestro WhatsApp. Respondemos en un máximo de 20 días hábiles.',
  legal_terminos:
    'La compra de cualquier producto digital de Endulcora otorga una licencia personal e intransferible de uso.\n\nLos precios están en pesos mexicanos. La entrega de eBooks es inmediata al confirmarse el pago, mediante enlace de descarga a tu correo.\n\nLas clases en vivo se imparten en la fecha publicada; si no puedes asistir, la grabación queda disponible 30 días.',
  legal_reembolso:
    'El apartado para reservar tu lugar en un taller presencial NO es reembolsable. Si no puedes asistir, avísanos y lo vemos contigo.\n\nPor tratarse de productos digitales descargables, no hay devoluciones una vez entregado el archivo.\n\nSi el archivo llega dañado, incompleto o no puedes abrirlo, lo reponemos sin costo. Escríbenos dentro de los 7 días siguientes a tu compra.\n\nEn cursos en vivo puedes cambiar tu fecha hasta 48 horas antes de la sesión.',
  legal_licencia:
    'Puedes usar el contenido para producir y vender tus propios productos, sin límite de piezas.\n\nNo puedes revender, regalar, subir a plataformas de descarga ni reproducir total o parcialmente el manual o las hojas de cálculo.\n\nSi vas a impartir clases con este material, escríbenos: existe una licencia para escuelas y talleres.',
  legal_inocuidad:
    'Las velas comestibles combinan alimento y fuego. Nunca las dejes encendidas sin vigilancia, cerca de niños, corrientes de aire o materiales inflamables.\n\nSe encienden por minutos, con fines sensoriales, y se apagan para consumir la grasa fundida tibia.\n\nVarias fórmulas contienen lácteos, frutos secos, ajonjolí y gluten: declara siempre los alérgenos y respeta la cadena de frío.',
};

const DEFAULT_PRODUCTS = [
  {
    categoria: 'ebook',
    etiqueta: 'VOLUMEN I',
    destacado: 'Más vendido',
    titulo: 'Velas Comestibles',
    subtitulo: 'El arte de derretir sabores',
    descripcionCorta: 'Guía técnica · Recetario · Negocio',
    bullets: [
      '50 fórmulas con maridaje y punto de fusión',
      'Capítulo completo de costeo, merma y precios',
      'Empaque, etiquetado y cadena de frío',
      'PDF de 137 páginas, descarga inmediata',
    ],
    precio: '499',
    precioAnterior: '1,000',
    boton: 'Comprar eBook',
    imagen: '',
  },
  {
    categoria: 'anexo',
    etiqueta: 'HOJA DE CÁLCULO',
    destacado: 'Anexo contable',
    titulo: 'Costos, Merma y Precios',
    subtitulo: '',
    descripcionCorta: 'Hoja 1 · Catálogo de insumos · Hoja 2 · Recetas · Hoja 3 · Costeo y precio',
    bullets: [
      'Costo por gramo automático de cada insumo',
      'Merma repartida con la fórmula correcta',
      'Precio de menudeo y mayoreo por canal',
      'Excel y Google Sheets, sin macros',
    ],
    precio: '249',
    precioAnterior: '',
    boton: 'Comprar anexo',
    imagen: '',
  },
  {
    categoria: 'ebook',
    etiqueta: 'PAQUETE COMPLETO',
    destacado: '',
    titulo: 'Oficios Dulces Vol. I + II',
    subtitulo: '',
    descripcionCorta:
      'Los dos manuales de la colección con sus dos anexos de costeo y la app de bolsillo para calcular precios desde el celular durante la producción.',
    bullets: [
      'Velas Comestibles (137 pp.)',
      'Galletas estilo Nueva York (113 pp.)',
      '2 hojas de costeo + app HTML',
      'Acceso a una clase en vivo de regalo',
    ],
    precio: '1,190',
    precioAnterior: '1,996',
    boton: 'Llevar el paquete',
    imagen: '',
  },
];

const DEFAULT_CURSOS = [
  {
    modalidad: 'En línea · 2 h',
    titulo: 'Velas de mantequilla trufada',
    descripcion: 'Del punto de fusión al montaje del pabilo comestible. Con costeo en vivo de tu pieza.',
    precio: '690',
  },
  {
    modalidad: 'Presencial · 5 h',
    titulo: 'Galletas estilo Nueva York',
    descripcion: 'Masa madurada, relleno y horneado. Sales con producto terminado y ficha técnica.',
    precio: '1,450',
  },
  {
    modalidad: 'En línea · 3 h',
    titulo: 'Costeo para cocinas pequeñas',
    descripcion: 'Arma tu catálogo de insumos, calcula merma real y fija precios por canal de venta.',
    precio: '590',
  },
];

// ---- Persistencia en PostgreSQL ----
// `data` vive en memoria mientras el proceso corre (rapido de leer, igual que
// antes); cada cambio se encola para guardarse en PostgreSQL en orden, sin
// bloquear la respuesta al navegador. init() debe terminar (await) antes de
// que el servidor empiece a aceptar peticiones.
let data = null;
let colaEscritura = Promise.resolve();

const DEFAULT_SEDES = ['Nativitas', 'División del Norte'];

function datosPorDefecto() {
  return {
    announcements: [],
    media: [],
    content: { ...DEFAULT_CONTENT },
    products: DEFAULT_PRODUCTS.map((p, i) => ({ id: i + 1, orden: i, ...p })),
    cursos: DEFAULT_CURSOS.map((c, i) => ({ id: i + 1, orden: i, ...c })),
    orders: [],
    membresiaPagos: [],
    users: [],
    heroCarrusel: [],
    promosTaller: [],
    subscribers: [],
    sedes: DEFAULT_SEDES.map((nombre, i) => ({ id: i + 1, nombre, imagenFondo: '', direccion: '', mapaLink: '' })),
    apartadosEbooks: [],
    sesionesTaller: [],
    inscripcionesTaller: [],
    recetariosTaller: [],
    registrosQr: [],
    registrosClaseGratis: [],
    masterclasses: [],
    envioConfirmacionClaseGratis: null,
    registrosVideoEnVivo: [],
    bibliotecaClases: [],
    contactosCampana: [],
    campanasCorreo: [],
    resenas: [],
    publicacionesComunidad: [],
    mensajesComunidad: [],
    comentariosGaleria: [],
    blogPosts: [],
    accesosClaseEnVivo: [],
    chatClaseEnVivo: [],
    contenidoMembresia: { recetarioUrl: '', recetarioNombre: '', recetarioMes: '', videoMostrar: false, videoYoutubeId: '', videoTitulo: '', videoMes: '', revistaUrl: '', revistaNombre: '', revistaNumero: '', whatsappGrupoUrl: '' },
  };
}

// Respaldo diario (22 nov 2026): guarda una copia completa de la base en
// app_data_respaldos y conserva los ultimos 14 dias. Si una escritura
// dana los datos, se puede regresar a la copia del dia anterior.
async function respaldarAhora() {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS app_data_respaldos (
      id SERIAL PRIMARY KEY, data JSONB NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const ult = await pool.query('SELECT creado_en FROM app_data_respaldos ORDER BY creado_en DESC LIMIT 1');
    if (ult.rows.length && Date.now() - new Date(ult.rows[0].creado_en).getTime() < 20 * 60 * 60 * 1000) return;
    await pool.query('INSERT INTO app_data_respaldos (data) SELECT data FROM app_data WHERE id = 1');
    await pool.query("DELETE FROM app_data_respaldos WHERE creado_en < now() - interval '14 days'");
    console.log('[store] Respaldo diario guardado.');
  } catch (e) {
    console.error('[store] No se pudo guardar el respaldo diario:', e.message);
  }
}
setTimeout(respaldarAhora, 5 * 60 * 1000).unref();
setInterval(respaldarAhora, 60 * 60 * 1000).unref();

async function persistirAhora() {
  await pool.query('UPDATE app_data SET data = $1, updated_at = now() WHERE id = 1', [JSON.stringify(data)]);
}

const TEXTO_VELAS_MEMBRESIA = '**¿Quieres calcular el costo y el precio de tus velas?** La calculadora de costos y las herramientas para emprender están en la **membresía Endulcora**: Básica $100 al mes (calculadora de costos básica) o Plus $199 al mes (calculadora completa, cotizador por WhatsApp y hoja de producción e insumos). Empiezas con 7 días gratis en www.endulcora.com/membresia.';

const TEXTO_EBOOK_MEMBRESIA = '**¿Quieres calcular el costo y el precio de lo que vendes?** La calculadora de costos y las herramientas para emprender están en la **membresía Endulcora**: Básica $100 al mes (calculadora de costos básica) o Plus $199 al mes (calculadora completa, cotizador por WhatsApp y hoja de producción e insumos). Empiezas con 7 días gratis en www.endulcora.com/membresia.';

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_data (
      id INT PRIMARY KEY DEFAULT 1,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  const res = await pool.query('SELECT data FROM app_data WHERE id = 1');
  if (res.rows.length) {
    data = res.rows[0].data;
    let changed = false;
    // 27 dic 2026 (la persona: «a partir de ya no se entrega ni la
    // calculadora ni la aplicación»): todos los eBooks quedan solo en PDF.
    // Su app deja de ir incluida, y su Excel, app y Paquete completo salen
    // de la venta (el link manda al eBook). Quien ya compró conserva lo que
    // tenía. Reversible: incluyeAnterior y retiradoA.
    if (!data._migEbooksSoloPdf) {
      try {
        const prods = data.products || [];
        const norm = (t) => (t || '').trim().toLowerCase();
        prods.filter((e) => e.categoria === 'ebook' && !e.ocultoEnCatalogo && !e.esPaquete && Array.isArray(e.incluye) && e.incluye.length).forEach((ebook) => {
          ebook.incluyeAnterior = ebook.incluye;
          ebook.incluye = [];
          ebook.productosRelacionados = [];
          if (!/membres/i.test(ebook.descripcionLarga || '')) ebook.descripcionLarga = (ebook.descripcionLarga || '') + '\n\n' + TEXTO_EBOOK_MEMBRESIA;
          const t = norm(ebook.titulo);
          prods.forEach((x) => {
            const tx = norm(x.titulo);
            if (x.id !== ebook.id && (tx === `anexo excel · ${t}` || tx === `app · ${t}` || tx === `${t} · paquete completo`)) {
              x.ocultoEnCatalogo = true;
              x.retiradoA = ebook.id;
            }
          });
        });
      } catch (e) { console.error('[store] No se pudieron dejar los eBooks solo en PDF:', e.message); }
      data._migEbooksSoloPdf = true;
      changed = true;
    }
    // 27 dic 2026 (la persona): Velas ya no entrega Excel ni app, solo el
    // PDF Versión 2027. El Paquete completo (producto 4) sale de la venta y
    // su página manda al eBook suelto (60); quien ya lo compró descarga la
    // Versión 2027. Reversible: los valores anteriores quedan en *Anterior.
    if (!data._migVelasSolo2027) {
      try {
        const prods = data.products || [];
        const ebook = prods.find((p) => p.categoria === 'ebook' && /^velas comestibles$/i.test((p.titulo || '').trim()));
        const paquete = prods.find((p) => /^velas comestibles · paquete completo$/i.test((p.titulo || '').trim()));
        if (ebook) {
          ebook.incluyeAnterior = ebook.incluye || [];
          ebook.incluye = [];
          ebook.productosRelacionados = [];
          if (!/membres/i.test(ebook.descripcionLarga || '')) {
            ebook.descripcionLarga = (ebook.descripcionLarga || '') + '\n\n' + TEXTO_VELAS_MEMBRESIA;
          }
        }
        if (paquete && ebook && ebook.archivo) {
          paquete.archivoAnterior = paquete.archivo;
          paquete.archivoNombreAnterior = paquete.archivoNombre;
          paquete.archivo = ebook.archivo;
          paquete.archivoNombre = ebook.archivoNombre;
          paquete.ocultoEnCatalogo = true;
          paquete.retiradoA = ebook.id;
        }
        if (ebook) prods.filter((x) => /^(anexo excel|app) · velas comestibles$/i.test((x.titulo || '').trim())).forEach((p) => { p.ocultoEnCatalogo = true; p.retiradoA = ebook.id; });
      } catch (e) { console.error('[store] No se pudo dejar Velas solo con la Versión 2027:', e.message); }
      data._migVelasSolo2027 = true;
      changed = true;
    }
    // Historial de masterclasses (Manuel, 13 nov 2026): cada masterclass
    // queda dada de alta con su fecha, horarios, etiqueta y recetario, para
    // que una nueva solo sea "alta + activar" desde /admin. Siembra las dos
    // pasadas y la de Casa de Jengibre (7 dic), que queda activa.
    if (!Array.isArray(data.masterclasses)) { data.masterclasses = []; changed = true; }
    // Politica de reembolso (22 nov 2026): el apartado de talleres no se
    // reembolsa (regla de Manuel). Se agrega una vez al texto guardado.
    if (!data._migReembolsoApartado && data.content && typeof data.content.legal_reembolso === 'string') {
      if (!/apartado/i.test(data.content.legal_reembolso)) data.content.legal_reembolso += '\n\n' + TEXTO_APARTADO_NO_REEMBOLSABLE;
      data._migReembolsoApartado = true;
      changed = true;
    }
    // Cambio de fechas (Manuel, 22 nov 2026): Manzanas Navidenas (Division)
    // pasa del jue 26 al vie 27 nov y Galleta Decorada Navidena (Nativitas)
    // del sab 28 al dom 29 nov. Se mueve la sesion y la copia de la fecha en
    // quien ya estuviera inscrito, para que sus correos digan la fecha nueva.
    if (!data._migFechas22Nov) {
      [
        { id: 398, titulo: /manzana/i, de: '2026-11-26', a: '2026-11-27' },
        { id: 534, titulo: /galleta decorada/i, de: '2026-11-28', a: '2026-11-29' },
      ].forEach((m) => {
        const ses = (data.sesionesTaller || []).find((x) => Number(x.id) === m.id);
        if (!ses || !m.titulo.test(ses.titulo || '') || !String(ses.fecha || '').startsWith(m.de)) return;
        ses.fecha = String(ses.fecha).replace(m.de, m.a);
        const ins = (data.inscripcionesTaller || []).filter((i) => Number(i.sesionTallerId) === m.id);
        ins.forEach((i) => { if (String(i.fecha || '').startsWith(m.de)) i.fecha = String(i.fecha).replace(m.de, m.a); });
        console.log('[fechas 22 nov] sesion ' + m.id + ' -> ' + m.a + ', inscritos: ' + ins.length);
      });
      data._migFechas22Nov = true;
      changed = true;
    }
    if (!data._migMasterclasses) {
      MASTERCLASSES_SEMILLA.forEach((m) => {
        if (!data.masterclasses.some((x) => x.fecha === m.fecha)) {
          data.masterclasses.push({ id: nextId(data.masterclasses), ...m, creadaEn: new Date().toISOString() });
        }
      });
      const jengibre = data.masterclasses.find((m) => m.slug === 'casa-de-jengibre');
      if (jengibre && data.content) Object.assign(data.content, contenidoDeMasterclass(jengibre, data.content));
      data._migMasterclasses = true;
      changed = true;
    }
    const defaults = datosPorDefecto();
    for (const key of Object.keys(defaults)) {
      if (!data[key]) {
        data[key] = defaults[key];
        changed = true;
      }
    }
    for (const key of Object.keys(DEFAULT_CONTENT)) {
      if (!Object.prototype.hasOwnProperty.call(data.content, key)) {
        data.content[key] = DEFAULT_CONTENT[key];
        changed = true;
      }
    }
    // Precio nuevo de talleres (Manuel, 16 nov 2026): $949 en la pagina y
    // en WhatsApp, apartado con $200. Una sola vez: cambia el precio con el
    // que se dan de alta los talleres y el de los talleres que aun no se dan
    // (los que seguian con $1,149/$400). A quien ya aparto un taller futuro
    // con anticipo se le recalcula el saldo con el precio nuevo (paga menos).
    if (!data._migPrecioTaller949) {
      const hoy = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
      if (data.content.taller_precio_default === '1149') data.content.taller_precio_default = '949';
      if (data.content.taller_anticipo_default === '400') data.content.taller_anticipo_default = '200';
      const futuras = new Map();
      (data.sesionesTaller || []).forEach((s) => {
        if (!s.fecha || String(s.fecha).slice(0, 10) < hoy) return;
        if (Number(s.precioTotal) === 1149) s.precioTotal = 949;
        if (Number(s.anticipo) === 400) s.anticipo = 200;
        futuras.set(Number(s.id), s);
      });
      (data.inscripcionesTaller || []).forEach((i) => {
        const ses = futuras.get(Number(i.sesionTallerId));
        if (!ses || i.tipoPago !== 'anticipo' || !ses.precioTotal || Number(i.precioMiembro) > 0) return;
        i.saldo = Math.max(0, ses.precioTotal - (Number(i.montoPagado) || 0));
      });
      data._migPrecioTaller949 = true;
      changed = true;
    }
    // Ajuste de Manuel (16 nov 2026, tarde): el precio real del taller es
    // $1,049 apartando con $400. Quien ya compro o aparto un taller futuro
    // a $949 conserva ese precio (precioPactado), asi su saldo no sube.
    // Ebooks (Manuel, 16 nov 2026): cada ebook a $150 y se entrega solo con
    // dos archivos: el PDF y la app HTML. El anexo Excel y el paquete ZIP
    // dejan de ofrecerse (quedan ocultos, no se borran). La app va como
    // "incluye" del ebook: al comprarlo se agrega sola al pedido en $0.
    if (!data._migEbooks150PdfHtml) {
      const porId = new Map((data.products || []).map((p) => [p.id, p]));
      (data.products || []).forEach((eb) => {
        if (eb.categoria !== 'ebook' || eb.esPaquete || !Array.isArray(eb.productosRelacionados)) return;
        const rel = eb.productosRelacionados.map((id) => porId.get(id)).filter(Boolean);
        const app = rel.find((r) => /\.html?$/i.test(r.archivoNombre || '') || /^App · /.test(r.titulo || ''));
        if (!app || String(eb.precio) !== '200') return;
        eb.precio = '150';
        eb.incluye = [app.id];
        eb.productosRelacionados = [];
        if (!Array.isArray(eb.bullets)) eb.bullets = [];
        if (!eb.bullets.some((b) => /HTML/.test(b))) eb.bullets.unshift('Incluye 2 archivos: el eBook en PDF y la app HTML para usarlo desde tu celular');
        rel.forEach((r) => { r.ocultoEnCatalogo = true; });
      });
      data._migEbooks150PdfHtml = true;
      changed = true;
    }
    if (data._migPrecioTaller949 && !data._migPrecioTaller1049) {
      const hoy = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
      if (data.content.taller_precio_default === '949') data.content.taller_precio_default = '1049';
      if (data.content.taller_anticipo_default === '200') data.content.taller_anticipo_default = '400';
      const futuras = new Map();
      (data.sesionesTaller || []).forEach((s) => {
        if (!s.fecha || String(s.fecha).slice(0, 10) < hoy) return;
        futuras.set(Number(s.id), Number(s.precioTotal) || 0);
        if (Number(s.precioTotal) === 949) s.precioTotal = 1049;
        if (Number(s.anticipo) === 200) s.anticipo = 400;
      });
      (data.inscripcionesTaller || []).forEach((i) => {
        const anterior = futuras.get(Number(i.sesionTallerId));
        if (anterior === 949 && !(Number(i.precioMiembro) > 0) && i.estadoPago !== 'cancelado') i.precioPactado = 949;
      });
      data._migPrecioTaller1049 = true;
      changed = true;
    }
    // Decision del 14 dic 2026: desde el 1 de enero 2027 el taller sube $100,
    // a $1,149 apartando con $400. Diciembre se queda en $1,049. Quien ya
    // compro o aparto una fecha de enero conserva su precio (precioPactado).
    if (data._migPrecioTaller1049 && !data._migPrecioTaller1149Ene27) {
      if (data.content.taller_precio_default === '1049') data.content.taller_precio_default = '1149';
      const subidas = new Set();
      (data.sesionesTaller || []).forEach((s) => {
        if (!s.fecha || String(s.fecha).slice(0, 10) < '2027-01-01') return;
        if (Number(s.precioTotal) === 1049) { s.precioTotal = 1149; subidas.add(Number(s.id)); }
      });
      (data.inscripcionesTaller || []).forEach((i) => {
        if (subidas.has(Number(i.sesionTallerId)) && !(Number(i.precioMiembro) > 0) && !(Number(i.precioPactado) > 0) && i.estadoPago !== 'cancelado') i.precioPactado = 1049;
      });
      data._migPrecioTaller1149Ene27 = true;
      changed = true;
    }
    (data.products || []).forEach((p) => {
      if (typeof p.descripcionLarga !== 'string') { p.descripcionLarga = ''; changed = true; }
      if (!Array.isArray(p.galeria)) { p.galeria = []; changed = true; }
      if (!Array.isArray(p.productosRelacionados)) {
        // Migra el campo anterior (solo anexos) al nuevo, mas general (cualquier producto).
        p.productosRelacionados = Array.isArray(p.anexosRelacionados) ? p.anexosRelacionados : [];
        delete p.anexosRelacionados;
        changed = true;
      }
      if (typeof p.esPaquete !== 'boolean') { p.esPaquete = false; changed = true; }
      if (typeof p.ocultoEnCatalogo !== 'boolean') { p.ocultoEnCatalogo = false; changed = true; }
      if (typeof p.precioMembresia !== 'string') {
        // Los paquetes completos ya existentes arrancan con $100 para clientes
        // con membresia activa; los demas productos quedan sin descuento.
        p.precioMembresia = p.esPaquete ? '100' : '';
        changed = true;
      }
      if (!p.slug) {
        p.slug = slugUnico(p.titulo, data.products, p.id);
        changed = true;
      }
    });
    (data.users || []).forEach((u) => {
      if (typeof u.telefono !== 'string') { u.telefono = ''; changed = true; }
      if (typeof u.membresiaEstado !== 'string') { u.membresiaEstado = 'ninguna'; changed = true; }
      if (typeof u.membresiaPreapprovalId !== 'string') { u.membresiaPreapprovalId = ''; changed = true; }
      // Vacio = sin fecha de corte (a los miembros que ya estaban activos
      // antes de este campo no se les oculta nada retroactivamente). De aqui
      // en adelante, cada vez que una membresia pasa a "activa" se guarda la
      // fecha, para que la biblioteca de clases solo muestre grabaciones
      // desde ese momento en adelante ("borron y cuenta nueva" si cancela y
      // se vuelve a suscribir despues).
      if (typeof u.membresiaActivaDesde !== 'string') { u.membresiaActivaDesde = ''; changed = true; }
      if (typeof u.fotoPerfilUrl !== 'string') { u.fotoPerfilUrl = ''; changed = true; }
      if (typeof u.registroRecordatorioEnviado !== 'boolean') { u.registroRecordatorioEnviado = false; changed = true; }
      // Mes de membresia de regalo desde el live (ver src/membresiaRegalo.js).
      // Vacios para todas las cuentas que ya existian: a nadie se le activa
      // nada retroactivamente.
      if (typeof u.membresiaOrigen !== 'string') { u.membresiaOrigen = ''; changed = true; }
      if (typeof u.membresiaRegaloHasta !== 'string') { u.membresiaRegaloHasta = ''; changed = true; }
      if (typeof u.membresiaRegaloCancelada !== 'boolean') { u.membresiaRegaloCancelada = false; changed = true; }
      if (!Array.isArray(u.regaloRecordatoriosEnviados)) { u.regaloRecordatoriosEnviados = []; changed = true; }
      if (typeof u.regaloRecetarioUrl !== 'string') { u.regaloRecetarioUrl = ''; changed = true; }
      if (typeof u.regaloRecetarioNombre !== 'string') { u.regaloRecetarioNombre = ''; changed = true; }
      if (typeof u.regaloPreapprovalId !== 'string') { u.regaloPreapprovalId = ''; changed = true; }
      // Altas manuales que ya existian (decision de Manuel, 9 nov 2026): activas
      // sin suscripcion de Mercado Pago ni regalo reciben 30 dias desde hoy,
      // sin domiciliar, con los recordatorios de 15, 3 y 1 dias. Corre una
      // sola vez por cuenta (bandera migAltaManual).
      if (typeof u.migAltaManual !== 'boolean') {
        if (u.membresiaEstado === 'activa' && !u.membresiaPreapprovalId && !u.membresiaRegaloHasta) {
          u.membresiaRegaloHasta = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
          u.membresiaRegaloCancelada = true;
          u.regaloRecordatoriosEnviados = [];
          u.membresiaOrigen = 'manual';
        }
        u.migAltaManual = true; changed = true;
      }
      // Cuenta de Mercado Pago con la que se activo el regalo, y si se le
      // nego por ya haberlo usado antes con otra cuenta (anti "regalo doble").
      if (typeof u.regaloPayerId !== 'string') { u.regaloPayerId = ''; changed = true; }
      if (typeof u.regaloRechazado !== 'boolean') { u.regaloRechazado = false; changed = true; }
      // Numero de suscriptor: fecha en la que se activo la membresia por
      // primera vez en su historia (no se vuelve a tocar despues, aunque
      // cancele y se vuelva a suscribir). A quien ya tenia membresia antes
      // de este campo se le calcula lo mejor posible con lo que ya existia:
      // su membresiaActivaDesde si la tiene, o la fecha en que creo su
      // cuenta si alguna vez tuvo membresia pero nunca se guardo esa fecha.
      if (typeof u.membresiaPrimeraActivacion !== 'string') {
        if (u.membresiaActivaDesde) {
          u.membresiaPrimeraActivacion = new Date(u.membresiaActivaDesde).toISOString();
        } else if (u.membresiaEstado && u.membresiaEstado !== 'ninguna') {
          u.membresiaPrimeraActivacion = u.createdAt || '';
        } else {
          u.membresiaPrimeraActivacion = '';
        }
        changed = true;
      }
    });
    (data.subscribers || []).forEach((s) => {
      if (typeof s.leadMagnetPaso !== 'number') { s.leadMagnetPaso = 0; changed = true; }
      if (typeof s.leadMagnetProximoEnvio === 'undefined') { s.leadMagnetProximoEnvio = null; changed = true; }
      if (typeof s.unsubToken !== 'string' || !s.unsubToken) { s.unsubToken = crypto.randomUUID(); changed = true; }
    });
    (data.bibliotecaClases || []).forEach((c) => {
      if (typeof c.recetarioUrl !== 'string') { c.recetarioUrl = ''; changed = true; }
      if (typeof c.recetarioNombre !== 'string') { c.recetarioNombre = ''; changed = true; }
    });
    if (typeof data.contenidoMembresia.videoMostrar !== 'boolean') { data.contenidoMembresia.videoMostrar = false; changed = true; }
    if (typeof data.contenidoMembresia.revistaUrl !== 'string') { data.contenidoMembresia.revistaUrl = ''; changed = true; }
    if (typeof data.contenidoMembresia.revistaNombre !== 'string') { data.contenidoMembresia.revistaNombre = ''; changed = true; }
    if (typeof data.contenidoMembresia.revistaNumero !== 'string') { data.contenidoMembresia.revistaNumero = ''; changed = true; }
    if (typeof data.contenidoMembresia.whatsappGrupoUrl !== 'string') { data.contenidoMembresia.whatsappGrupoUrl = ''; changed = true; }
    // El link del grupo de WhatsApp vivio brevemente en el contenido
    // publico (data.content.whatsapp_grupo_miembros_url) antes de moverlo
    // aqui, a contenidoMembresia, que si revisa membresia activa. Si alguien
    // alcanzo a guardarlo ahi, se rescata el valor y se borra ese campo para
    // que no quede expuesto sin querer via /api/content.
    if (data.content && typeof data.content.whatsapp_grupo_miembros_url === 'string') {
      if (!data.contenidoMembresia.whatsappGrupoUrl && data.content.whatsapp_grupo_miembros_url) {
        data.contenidoMembresia.whatsappGrupoUrl = data.content.whatsapp_grupo_miembros_url;
      }
      delete data.content.whatsapp_grupo_miembros_url;
      changed = true;
    }
    // Semilla de la primera revista mensual (solo la primera vez que arranca
    // el servidor despues de este cambio; si ya hay una revista publicada
    // -sea esta u otra que suba el admin despues- no se vuelve a tocar).
    if (!data.contenidoMembresia.revistaUrl) {
      const origenRevista = path.join(__dirname, '..', 'seed-archivos', 'revista-mensual', 'Endulcora_Revista_N01.pdf');
      if (fs.existsSync(origenRevista)) {
        const destino = `${crypto.randomUUID()}.pdf`;
        fs.copyFileSync(origenRevista, path.join(UPLOAD_DIR, destino));
        data.contenidoMembresia.revistaUrl = `/uploads/${destino}`;
        data.contenidoMembresia.revistaNombre = 'Endulcora_Revista_N01.pdf';
        data.contenidoMembresia.revistaNumero = data.contenidoMembresia.revistaNumero || 'N.º 1';
        changed = true;
      }
    }
    // Carga el PDF del eBook de Velas Comestibles (el producto ya existia,
    // con su precio, bullets e imagen reales, pero le faltaba el archivo
    // descargable). Solo corre si el producto sigue sin archivo — no pisa
    // uno que ya se haya subido despues a mano desde /admin.
    {
      const velasEbook = data.products.find((p) => p.slug === 'velas-comestibles');
      if (velasEbook && !velasEbook.archivo) {
        const origen = path.join(__dirname, '..', 'seed-archivos', 'velas-comestibles', 'Endulcora_Velas_Comestibles_eBook.pdf');
        if (fs.existsSync(origen)) {
          const destino = `${crypto.randomUUID()}.pdf`;
          fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
          velasEbook.archivo = `/uploads/${destino}`;
          velasEbook.archivoNombre = 'Endulcora_Velas_Comestibles_eBook.pdf';
          changed = true;
        }
      }
    }
    // Arma la familia de Velas Comestibles (Anexo Excel + App + Paquete
    // completo), igual que Tamales/Nogada/etc, pero sin recrear el eBook
    // principal (ese ya existia con su contenido real: precio, bullets,
    // imagen). Los 3 quedan ocultos del catalogo, solo se compran desde la
    // pagina del eBook. Corre una sola vez.
    if (!data._migFamiliaVelasComestibles) {
      const velasEbook = data.products.find((p) => p.slug === 'velas-comestibles');
      if (velasEbook) {
        const SEED_DIR = path.join(__dirname, '..', 'seed-archivos', 'velas-comestibles');
        const nuevoSatelite = (titulo, categoriaItem, precio, boton, nombreArchivo) => {
          const item = {
            id: nextId(data.products),
            orden: data.products.length,
            categoria: categoriaItem,
            etiqueta: '',
            destacado: '',
            titulo,
            subtitulo: '',
            descripcionCorta: '',
            descripcionLarga: '',
            bullets: [],
            precio,
            precioAnterior: '',
            precioMembresia: '',
            boton,
            imagen: '',
            galeria: [],
            archivo: '',
            archivoNombre: '',
            slug: '',
            productosRelacionados: [],
            esPaquete: false,
            ocultoEnCatalogo: true,
          };
          item.slug = slugUnico(titulo, data.products, item.id);
          data.products.push(item);
          if (nombreArchivo) {
            const origen = path.join(SEED_DIR, nombreArchivo);
            if (fs.existsSync(origen)) {
              const destino = `${crypto.randomUUID()}${path.extname(nombreArchivo)}`;
              fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
              item.archivo = `/uploads/${destino}`;
              item.archivoNombre = nombreArchivo;
            }
          }
          return item;
        };
        const anexo = nuevoSatelite('Anexo Excel · Velas Comestibles', 'anexo', '50', 'Añadir anexo Excel al carrito', 'Endulcora_Velas_Comestibles_Calculadora_Costos_Merma_Precios.xlsx');
        const app = nuevoSatelite('App · Velas Comestibles', 'ebook', '50', 'Añadir app al carrito', 'Endulcora_Velas_Comestibles_APP.html');
        const paquete = nuevoSatelite('Velas Comestibles · Paquete completo', 'ebook', '149', 'Comprar paquete completo', 'Paquete_Completo.zip');
        paquete.esPaquete = true;
        paquete.precioMembresia = '100';
        velasEbook.productosRelacionados = [anexo.id, app.id, paquete.id];
      }
      data._migFamiliaVelasComestibles = true;
      changed = true;
    }
    // Arma la familia de Roles Gourmet (Anexo Excel + App + Paquete
    // completo), igual que Velas Comestibles: el eBook ya existia con su
    // precio, foto y galeria reales (slug 'roles-gourmet-especial'), solo
    // le faltaba el archivo descargable. Los 3 satelites quedan ocultos del
    // catalogo, solo se compran desde la pagina del eBook. Corre una vez.
    if (!data._migFamiliaRolesGourmet) {
      const rolesEbook = data.products.find((p) => p.slug === 'roles-gourmet-especial');
      if (rolesEbook) {
        const SEED_DIR = path.join(__dirname, '..', 'seed-archivos', 'roles-gourmet');
        const nuevoSatelite = (titulo, categoriaItem, precio, boton, nombreArchivo) => {
          const item = {
            id: nextId(data.products),
            orden: data.products.length,
            categoria: categoriaItem,
            etiqueta: '',
            destacado: '',
            titulo,
            subtitulo: '',
            descripcionCorta: '',
            descripcionLarga: '',
            bullets: [],
            precio,
            precioAnterior: '',
            precioMembresia: '',
            boton,
            imagen: '',
            galeria: [],
            archivo: '',
            archivoNombre: '',
            slug: '',
            productosRelacionados: [],
            esPaquete: false,
            ocultoEnCatalogo: true,
          };
          item.slug = slugUnico(titulo, data.products, item.id);
          data.products.push(item);
          if (nombreArchivo) {
            const origen = path.join(SEED_DIR, nombreArchivo);
            if (fs.existsSync(origen)) {
              const destino = `${crypto.randomUUID()}${path.extname(nombreArchivo)}`;
              fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
              item.archivo = `/uploads/${destino}`;
              item.archivoNombre = nombreArchivo;
            }
          }
          return item;
        };
        if (!rolesEbook.archivo) {
          const origenEbook = path.join(SEED_DIR, 'Endulcora_Roles_Gourmet_eBook.pdf');
          if (fs.existsSync(origenEbook)) {
            const destino = `${crypto.randomUUID()}.pdf`;
            fs.copyFileSync(origenEbook, path.join(UPLOAD_DIR, destino));
            rolesEbook.archivo = `/uploads/${destino}`;
            rolesEbook.archivoNombre = 'Endulcora_Roles_Gourmet_eBook.pdf';
          }
        }
        const anexo = nuevoSatelite('Anexo Excel · Roles Gourmet', 'anexo', '50', 'Añadir anexo Excel al carrito', 'Endulcora_Roles_Gourmet_Calculadora_Costos_Merma_Precios.xlsx');
        const app = nuevoSatelite('App · Roles Gourmet', 'ebook', '50', 'Añadir app al carrito', 'Endulcora_Roles_Gourmet_APP.html');
        const paquete = nuevoSatelite('Roles Gourmet · Paquete completo', 'ebook', '149', 'Comprar paquete completo', 'Paquete_Completo.zip');
        paquete.esPaquete = true;
        paquete.precioMembresia = '100';
        rolesEbook.productosRelacionados = [anexo.id, app.id, paquete.id];
      }
      data._migFamiliaRolesGourmet = true;
      changed = true;
    }
    // Campos nuevos para fotos de clientes: reseñas, comunidad y galeria.
    // Todo lo que ya existia (creado por el admin, o ya publicado) se marca
    // 'aprobado' para no desaparecer — solo lo nuevo que suban los clientes
    // empieza en 'pendiente'.
    (data.resenas || []).forEach((r) => {
      if (typeof r.imagen !== 'string') { r.imagen = ''; changed = true; }
      if (typeof r.imagenNombre !== 'string') { r.imagenNombre = ''; changed = true; }
      if (typeof r.fotoAutor !== 'string') { r.fotoAutor = ''; changed = true; }
    });
    (data.publicacionesComunidad || []).forEach((p) => {
      if (typeof p.userId === 'undefined') { p.userId = null; changed = true; }
      if (typeof p.nombreAutor !== 'string') { p.nombreAutor = ''; changed = true; }
      if (typeof p.fotoAutor !== 'string') { p.fotoAutor = ''; changed = true; }
      if (typeof p.video !== 'string') { p.video = ''; changed = true; }
      if (typeof p.videoNombre !== 'string') { p.videoNombre = ''; changed = true; }
      if (typeof p.estado !== 'string') { p.estado = 'aprobado'; changed = true; }
    });
    (data.mensajesComunidad || []).forEach((m) => {
      if (typeof m.imagen !== 'string') { m.imagen = ''; changed = true; }
      if (typeof m.imagenNombre !== 'string') { m.imagenNombre = ''; changed = true; }
      if (typeof m.fotoAutor !== 'string') { m.fotoAutor = ''; changed = true; }
    });
    (data.media || []).forEach((m) => {
      if (typeof m.userId === 'undefined') { m.userId = null; changed = true; }
      if (typeof m.nombreAutor !== 'string') { m.nombreAutor = ''; changed = true; }
      if (typeof m.estado !== 'string') { m.estado = 'aprobado'; changed = true; }
    });
    // Reemplaza un producto "paquete completo" antiguo (un solo articulo)
    // por una familia de 4: eBook (principal, visible en el catalogo) +
    // Anexo Excel + App + Paquete completo (estos 3 ocultos del catalogo,
    // solo se compran desde la pagina del eBook). Precios estandar de la
    // linea de eBooks: eBook $99, Anexo $50, App $50, Paquete $149.
    // Para agregar un producto nuevo a esta lista: sube sus 3 archivos a
    // seed-archivos/<carpetaSeed>/ y agrega una entrada a
    // FAMILIAS_A_DESGLOSAR. Cada entrada corre una sola vez.
    const PRECIOS_LINEA_EBOOKS = { ebook: '150', anexo: '50', app: '50', paquete: '250' };
    async function crearFamiliaEbookDesglosada({ tituloBase, categoria, carpetaSeed, archivos }) {
      const SEED_DIR = path.join(__dirname, '..', 'seed-archivos', carpetaSeed);
      const nuevoProducto = (titulo, categoriaItem, precio, boton, nombreArchivo) => {
        const item = {
          id: nextId(data.products),
          orden: data.products.length,
          categoria: categoriaItem,
          etiqueta: '',
          destacado: '',
          titulo,
          subtitulo: '',
          descripcionCorta: '',
          descripcionLarga: '',
          bullets: [],
          precio,
          precioAnterior: '',
          precioMembresia: '',
          boton,
          imagen: '',
          galeria: [],
          archivo: '',
          archivoNombre: '',
          slug: '',
          productosRelacionados: [],
          esPaquete: false,
          ocultoEnCatalogo: false,
          apartado: '',
        };
        item.slug = slugUnico(titulo, data.products, item.id);
        data.products.push(item);
        if (nombreArchivo) {
          const origen = path.join(SEED_DIR, nombreArchivo);
          if (fs.existsSync(origen)) {
            const destino = `${crypto.randomUUID()}${path.extname(nombreArchivo)}`;
            fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
            item.archivo = `/uploads/${destino}`;
            item.archivoNombre = nombreArchivo;
          }
        }
        return item;
      };
      const anexo = nuevoProducto(`Anexo Excel · ${tituloBase}`, 'anexo', PRECIOS_LINEA_EBOOKS.anexo, 'Añadir anexo Excel al carrito', archivos.anexo);
      const app = nuevoProducto(`App · ${tituloBase}`, categoria, PRECIOS_LINEA_EBOOKS.app, 'Añadir app al carrito', archivos.app);
      anexo.ocultoEnCatalogo = true;
      app.ocultoEnCatalogo = true;
      const paquete = nuevoProducto(`${tituloBase} · Paquete completo`, categoria, PRECIOS_LINEA_EBOOKS.paquete, 'Comprar paquete completo', archivos.paquete || null);
      paquete.esPaquete = true;
      paquete.ocultoEnCatalogo = true;
      paquete.precioMembresia = '100';
      const ebook = nuevoProducto(tituloBase, categoria, PRECIOS_LINEA_EBOOKS.ebook, 'Agregar al carrito', archivos.ebook);
      ebook.productosRelacionados = [];
      ebook.incluye = [app.id];
      ebook.bullets = ['Incluye 2 archivos: el eBook en PDF y la app HTML para usarlo desde tu celular'];
      // Portada: si se manda una foto pre-generada, se usa esa. Si no, se
      // genera sola a partir de la primera pagina del PDF del ebook, igual
      // que cuando el administrador sube un PDF a mano desde /admin.
      if (archivos.portada) {
        const origenPortada = path.join(SEED_DIR, archivos.portada);
        if (fs.existsSync(origenPortada)) {
          const destinoPortada = `${crypto.randomUUID()}${path.extname(archivos.portada)}`;
          fs.copyFileSync(origenPortada, path.join(UPLOAD_DIR, destinoPortada));
          ebook.imagen = `/uploads/${destinoPortada}`;
        }
      } else if (ebook.archivo) {
        try {
          const buffer = await generarCaratulaPDF(path.join(UPLOAD_DIR, path.basename(ebook.archivo)));
          if (buffer) {
            const destinoPortada = `${crypto.randomUUID()}.png`;
            fs.writeFileSync(path.join(UPLOAD_DIR, destinoPortada), buffer);
            ebook.imagen = `/uploads/${destinoPortada}`;
          }
        } catch (e) {
          console.error(`[store] No se pudo generar la caratula automatica de "${tituloBase}":`, e.message);
        }
      }
    }
    const FAMILIAS_A_DESGLOSAR = [
      {
        tituloViejo: 'Galletas Tipo New York · Paquete completo',
        tituloBase: 'Galletas Tipo New York',
        categoria: 'ebook',
        carpetaSeed: 'galletas-tipo-new-york',
        archivos: { ebook: 'Endulcora_Galletas_NY_eBook.pdf', anexo: 'Endulcora_Galletas_NY_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Galletas_NY_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloViejo: 'Repostería para Diabéticos · Paquete completo',
        tituloBase: 'Repostería para Diabéticos',
        categoria: 'ebook',
        carpetaSeed: 'reposteria-para-diabeticos',
        archivos: { ebook: 'Endulcora_Reposteria_Diabeticos_eBook.pdf', anexo: 'Endulcora_Reposteria_Diabeticos_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Reposteria_Diabeticos_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        // Productos nuevos, sin producto viejo que borrar.
        tituloBase: 'Tamales Oaxaqueños',
        categoria: 'ebook',
        carpetaSeed: 'tamales-oaxaquenos',
        archivos: { ebook: 'Endulcora_Tamales_Oaxaquenos_eBook.pdf', anexo: 'Endulcora_Tamales_Oaxaquenos_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Tamales_Oaxaquenos_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Tamales Regionales',
        categoria: 'ebook',
        carpetaSeed: 'tamales-regionales',
        archivos: { ebook: 'Endulcora_Tamales_Regionales_eBook.pdf', anexo: 'Endulcora_Tamales_Regionales_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Tamales_Regionales_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Panadería Mexicana Salada',
        categoria: 'ebook',
        carpetaSeed: 'panaderia-mexicana-salada',
        archivos: { ebook: 'Endulcora_Panaderia_Mexicana_Salada_eBook.pdf', anexo: 'Endulcora_Panaderia_Mexicana_Salada_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Panaderia_Mexicana_Salada_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Nogada de Autor',
        categoria: 'ebook',
        carpetaSeed: 'nogada-de-autor',
        archivos: { ebook: 'Endulcora_Nogada_de_Autor_eBook.pdf', anexo: 'Endulcora_Nogada_de_Autor_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Nogada_de_Autor_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Dulces Mexicanos Tradicionales',
        categoria: 'ebook',
        carpetaSeed: 'dulces-mexicanos-tradicionales',
        archivos: { ebook: 'Endulcora_Dulces_Mexicanos_Tradicionales_eBook.pdf', anexo: 'Endulcora_Dulces_Mexicanos_Tradicionales_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Dulces_Mexicanos_Tradicionales_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Panqués y Pound Cakes Gourmet',
        categoria: 'ebook',
        carpetaSeed: 'panques-pound-cakes-gourmet',
        archivos: { ebook: 'Endulcora_Panques_Pound_Cakes_Gourmet_eBook.pdf', anexo: 'Endulcora_Panques_Pound_Cakes_Gourmet_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Panques_Pound_Cakes_Gourmet_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada.png' },
      },
      {
        tituloBase: 'Coctelería Mexicana',
        categoria: 'ebook',
        carpetaSeed: 'cocteleria-mexicana',
        archivos: { ebook: 'Endulcora_Cocteleria_Mexicana_eBook.pdf', anexo: 'Endulcora_Cocteleria_Mexicana_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Cocteleria_Mexicana_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada.png' },
      },
      {
        tituloBase: 'Palomitas Gourmet de Autor',
        categoria: 'ebook',
        carpetaSeed: 'palomitas-gourmet-de-autor',
        archivos: { ebook: 'Endulcora_Palomitas_Gourmet_de_Autor_eBook.pdf', anexo: 'Endulcora_Palomitas_Gourmet_de_Autor_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Palomitas_Gourmet_de_Autor_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada.png' },
      },
      {
        tituloBase: 'Tacos de Canasta',
        categoria: 'ebook',
        carpetaSeed: 'tacos-de-canasta',
        archivos: { ebook: 'Endulcora_Tacos_de_Canasta_eBook.pdf', anexo: 'Endulcora_Tacos_de_Canasta_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Tacos_de_Canasta_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada.png' },
      },
      {
        tituloBase: 'Tiramisú Douyin',
        categoria: 'ebook',
        carpetaSeed: 'tiramisu-douyin',
        archivos: { ebook: 'Endulcora_Tiramisu_Douyin_eBook.pdf', anexo: 'Endulcora_Tiramisu_Douyin_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Tiramisu_Douyin_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada.png' },
      },
      {
        tituloBase: 'Cocina Española',
        categoria: 'ebook',
        carpetaSeed: 'cocina-espanola',
        archivos: { ebook: 'Endulcora_Cocina_Espanola_eBook.pdf', anexo: 'Endulcora_Cocina_Espanola_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Cocina_Espanola_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada_Foto.jpeg' },
      },
      {
        tituloBase: 'Macarons',
        categoria: 'ebook',
        carpetaSeed: 'macarons',
        archivos: { ebook: 'Endulcora_Macarons_eBook.pdf', anexo: 'Endulcora_Macarons_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Macarons_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada_Foto.jpeg' },
      },
      {
        tituloBase: 'Pizza',
        categoria: 'ebook',
        carpetaSeed: 'pizza',
        archivos: { ebook: 'Endulcora_Pizza_eBook.pdf', anexo: 'Endulcora_Pizza_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Pizza_APP.html', paquete: 'Paquete_Completo.zip', portada: 'Portada_Foto.jpeg' },
      },
      {
        tituloBase: 'Pastelería Básica',
        categoria: 'ebook',
        carpetaSeed: 'pasteleria-basica',
        archivos: { ebook: 'Endulcora_Pasteleria_Basica_eBook.pdf', anexo: 'Endulcora_Pasteleria_Basica_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Pasteleria_Basica_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Pan de Muerto',
        categoria: 'ebook',
        carpetaSeed: 'pan-de-muerto',
        archivos: { ebook: 'Endulcora_Pan_de_Muerto_eBook.pdf', anexo: 'Endulcora_Pan_de_Muerto_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Pan_de_Muerto_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Masa Madre',
        categoria: 'ebook',
        carpetaSeed: 'masa-madre',
        archivos: { ebook: 'Endulcora_Masa_Madre_eBook.pdf', anexo: 'Endulcora_Masa_Madre_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Masa_Madre_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Postres en Vaso',
        categoria: 'ebook',
        carpetaSeed: 'postres-en-vaso',
        archivos: { ebook: 'Endulcora_Postres_en_Vaso_eBook.pdf', anexo: 'Endulcora_Postres_en_Vaso_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Postres_en_Vaso_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Sushi',
        categoria: 'ebook',
        carpetaSeed: 'sushi',
        archivos: { ebook: 'Endulcora_Sushi_eBook.pdf', anexo: 'Endulcora_Sushi_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Sushi_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Tablas de Charcutería',
        categoria: 'ebook',
        carpetaSeed: 'tablas-charcuteria',
        archivos: { ebook: 'Endulcora_Tablas_de_Charcuteria_eBook.pdf', anexo: 'Endulcora_Tablas_de_Charcuteria_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Tablas_de_Charcuteria_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Fresas Cubiertas',
        categoria: 'ebook',
        carpetaSeed: 'fresas-cubiertas',
        archivos: { ebook: 'Endulcora_Fresas_Cubiertas_eBook.pdf', anexo: 'Endulcora_Fresas_Cubiertas_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Fresas_Cubiertas_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'Barbacoa',
        categoria: 'ebook',
        carpetaSeed: 'barbacoa',
        archivos: { ebook: 'Endulcora_Barbacoa_eBook.pdf', anexo: 'Endulcora_Barbacoa_Calculadora_Costos_Merma_Precios.xlsx', app: 'Endulcora_Barbacoa_APP.html', paquete: 'Paquete_Completo.zip' },
      },
      // Los 5 que mando Manuel el 23 oct — sin paquete completo (no se
      // incluyo ese zip), la portada se genera sola de la primera pagina
      // del PDF como con cualquier otro que no trae foto profesional.
      {
        tituloBase: 'Aguas Michoacanas',
        categoria: 'ebook',
        carpetaSeed: 'aguas-michoacanas',
        archivos: { ebook: 'EBOOK_AGUAS_MICHOACANAS_Endulcora.pdf', anexo: 'ANEXO_1_Aguas_Michoacanas_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Aguas_Michoacanas_APP_Costos_Endulcora.html' },
      },
      {
        tituloBase: 'Galletas Decoradas',
        categoria: 'ebook',
        carpetaSeed: 'galletas-decoradas',
        archivos: { ebook: 'EBOOK_GALLETAS_DECORADAS_Endulcora.pdf', anexo: 'ANEXO_1_Galletas_Decoradas_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Galletas_Decoradas_APP_Costos_Endulcora.html' },
      },
      {
        tituloBase: 'Gomas y Gomitas',
        categoria: 'ebook',
        carpetaSeed: 'gomas-y-gomitas',
        archivos: { ebook: 'EBOOK_GOMAS_Y_GOMITAS_Endulcora.pdf', anexo: 'ANEXO_1_Gomitas_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Gomitas_APP_Costos_Endulcora.html' },
      },
      {
        tituloBase: 'Pan de Muerto Gourmet',
        categoria: 'ebook',
        carpetaSeed: 'pan-de-muerto-gourmet',
        archivos: { ebook: 'EBOOK_PAN_DE_MUERTO_GOURMET_Endulcora.pdf', anexo: 'ANEXO_1_Pan_de_Muerto_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Pan_de_Muerto_APP_Costos_Endulcora.html' },
      },
      {
        tituloBase: 'Pastelería Científica para Diabéticos',
        categoria: 'ebook',
        carpetaSeed: 'pasteleria-cientifica-diabeticos',
        archivos: { ebook: 'EBOOK_PASTELERIA_CIENTIFICA_DIABETICOS_Endulcora.pdf', anexo: 'ANEXO_1_Pasteleria_Diabeticos_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Pasteleria_Diabeticos_APP_Costos_Endulcora.html' },
      },
      {
        tituloBase: 'Pumpkin Spice',
        categoria: 'ebook',
        carpetaSeed: 'pumpkin-spice',
        archivos: { ebook: 'EBOOK_PUMPKIN_SPICE_Endulcora.pdf', anexo: 'ANEXO_1_Pumpkin_Spice_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_Pumpkin_Spice_APP_Costos_Endulcora.html', paquete: 'Paquete_Completo.zip' },
      },
      {
        tituloBase: 'La Cosecha de Otoño',
        categoria: 'ebook',
        carpetaSeed: 'la-cosecha-de-otono',
        archivos: { ebook: 'EBOOK_LA_COSECHA_DE_OTONO_Endulcora.pdf', anexo: 'ANEXO_1_La_Cosecha_de_Otono_Costeo_Merma_Precios_Endulcora.xlsx', app: 'ANEXO_2_La_Cosecha_de_Otono_APP_Costos_Endulcora.html', paquete: 'Paquete_Completo.zip' },
      },
      // Los 5 que mando Manuel el 26 nov — sin paquete completo ni portada,
      // igual que el lote del 23 oct: la portada se genera sola de la
      // primera pagina del PDF.
      {
        tituloBase: 'Cocina Argentina',
        categoria: 'ebook',
        carpetaSeed: 'cocina-argentina',
        archivos: { ebook: 'Cocina_Argentina_Endulcora.pdf', anexo: 'Anexo1_Cocina_Argentina.xlsx', app: 'Anexo2_App_Cocina_Argentina.html' },
      },
      {
        tituloBase: 'Empanadas Argentinas',
        categoria: 'ebook',
        carpetaSeed: 'empanadas-argentinas',
        archivos: { ebook: 'Empanadas_Argentinas_Endulcora.pdf', anexo: 'Anexo1_Empanadas_Argentinas.xlsx', app: 'Anexo2_App_Empanadas_Argentinas.html' },
      },
      {
        tituloBase: 'Bombonería',
        categoria: 'ebook',
        carpetaSeed: 'bomboneria',
        archivos: { ebook: 'Bomboneria_Endulcora.pdf', anexo: 'Anexo1_Bomboneria.xlsx', app: 'Anexo2_App_Bomboneria.html' },
      },
      {
        tituloBase: 'Panes Laminados',
        categoria: 'ebook',
        carpetaSeed: 'panes-laminados',
        archivos: { ebook: 'Panes_Laminados_Endulcora.pdf', anexo: 'Anexo1_Panes_Laminados.xlsx', app: 'Anexo2_App_Panes_Laminados.html' },
      },
      {
        tituloBase: 'Galletería Fina',
        categoria: 'ebook',
        carpetaSeed: 'galleteria-fina',
        archivos: { ebook: 'Galleteria_Fina_Endulcora.pdf', anexo: 'Anexo1_Galleteria_Fina.xlsx', app: 'Anexo2_App_Galleteria_Fina.html' },
      },
      // Lote del 7 dic — mismo patron simplificado, sin paquete ni portada.
      {
        tituloBase: 'Coctelería de Barrio',
        categoria: 'ebook',
        carpetaSeed: 'cocteleria-de-barrio',
        archivos: { ebook: 'Cocteleria_de_Barrio_Endulcora.pdf', anexo: 'Anexo1_Cocteleria_de_Barrio.xlsx', app: 'Anexo2_App_Cocteleria_de_Barrio.html' },
      },
      {
        tituloBase: 'Crepas',
        categoria: 'ebook',
        carpetaSeed: 'crepas',
        archivos: { ebook: 'Crepas_Endulcora.pdf', anexo: 'Anexo1_Crepas.xlsx', app: 'Anexo2_App_Crepas.html' },
      },
      {
        tituloBase: 'Cake Roll',
        categoria: 'ebook',
        carpetaSeed: 'cake-roll',
        archivos: { ebook: 'Cake_Roll_Endulcora.pdf', anexo: 'Anexo1_Cake_Roll.xlsx', app: 'Anexo2_App_Cake_Roll.html' },
      },
      {
        tituloBase: 'Pays y Tartas',
        categoria: 'ebook',
        carpetaSeed: 'pays-y-tartas',
        archivos: { ebook: 'Pays_y_Tartas_Endulcora.pdf', anexo: 'Anexo1_Pays_y_Tartas.xlsx', app: 'Anexo2_App_Pays_y_Tartas.html' },
      },
      {
        tituloBase: 'Cheesecakes Horneados',
        categoria: 'ebook',
        carpetaSeed: 'cheesecakes-horneados',
        archivos: { ebook: 'Cheesecakes_Horneados_Endulcora.pdf', anexo: 'Anexo1_Cheesecakes_Horneados.xlsx', app: 'Anexo2_App_Cheesecakes_Horneados.html' },
      },
      {
        tituloBase: 'Postres Navideños',
        categoria: 'ebook',
        carpetaSeed: 'postres-navidenos',
        archivos: { ebook: 'Postres_Navidenos_Endulcora.pdf', anexo: 'Anexo1_Postres_Navidenos.xlsx', app: 'Anexo2_App_Postres_Navidenos.html' },
      },
    ];
    for (const familia of FAMILIAS_A_DESGLOSAR) {
      const flag = `_migDesglose_${slugify(familia.tituloBase)}`;
      if (data[flag]) continue;
      if (familia.tituloViejo) {
        const viejo = data.products.find((p) => (p.titulo || '').toLowerCase() === familia.tituloViejo.toLowerCase());
        if (!viejo) continue;
        data.products = data.products.filter((p) => p.id !== viejo.id);
        if (typeof viejo.imagen === 'string' && viejo.imagen.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(viejo.imagen)), () => {});
        }
        if (typeof viejo.archivo === 'string' && viejo.archivo.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(viejo.archivo)), () => {});
        }
      }
      await crearFamiliaEbookDesglosada(familia);
      data[flag] = true;
      changed = true;
    }
    // Roles Gourmet estaba sin apartado (dic 2026): va en Panaderia y Reposteria.
    if (!data._migApartadoRoles) {
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && !p.apartado && p.slug === 'roles-gourmet') p.apartado = 'panaderia';
      });
      data._migApartadoRoles = true;
      changed = true;
    }
    // Los eBooks de otono (nov 2026) van en Panaderia y Reposteria.
    if (!data._migApartadoEbooksOtono) {
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && ['Pumpkin Spice', 'La Cosecha de Otoño'].includes(p.titulo)) p.apartado = 'panaderia';
      });
      data._migApartadoEbooksOtono = true;
      changed = true;
    }
    // Los 5 del 26 nov: Argentina en Comida Internacional (junto con Cocina
    // Española), el resto en Panaderia y Reposteria.
    if (!data._migApartadoEbooks26Nov) {
      const APARTADO_26_NOV = {
        'Cocina Argentina': 'internacional',
        'Empanadas Argentinas': 'internacional',
        'Bombonería': 'panaderia',
        'Panes Laminados': 'panaderia',
        'Galletería Fina': 'panaderia',
      };
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && APARTADO_26_NOV[p.titulo]) p.apartado = APARTADO_26_NOV[p.titulo];
      });
      data._migApartadoEbooks26Nov = true;
      changed = true;
    }
    if (!data._migApartadoEbooks7Dic) {
      const APARTADO_7_DIC = {
        'Coctelería de Barrio': 'mexicana',
        'Pays y Tartas': 'panaderia',
        'Cheesecakes Horneados': 'panaderia',
        'Postres Navideños': 'mexicana',
      };
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && APARTADO_7_DIC[p.titulo]) p.apartado = APARTADO_7_DIC[p.titulo];
      });
      data._migApartadoEbooks7Dic = true;
      changed = true;
    }
    if (!data._migApartadoCrepas) {
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && p.titulo === 'Crepas') p.apartado = 'internacional';
      });
      data._migApartadoCrepas = true;
      changed = true;
    }
    if (!data._migApartadoCakeRoll) {
      (data.products || []).forEach((p) => {
        if (p.categoria === 'ebook' && !p.esPaquete && p.titulo === 'Cake Roll') p.apartado = 'panaderia';
      });
      data._migApartadoCakeRoll = true;
      changed = true;
    }
    // eBooks nuevos del 18 dic 2026: solo PDF + modelo de negocio (desde
    // ese dia ya no hay anexo Excel ni app). Cada uno corre una sola vez.
    const EBOOKS_SOLO_PDF = [
      {
        flag: '_migEbookRoscaReyes', titulo: 'Rosca de Reyes', carpetaSeed: 'rosca-de-reyes', apartado: 'panaderia',
        pdf: 'Rosca_de_Reyes_Endulcora.pdf', portada: 'Portada_Foto.jpg',
        subtitulo: 'Para venta · 55 fórmulas + modelo de negocio',
        descripcionCorta: '55 fórmulas de rosca para vender: clásicas, rellenas, de tendencia (como la Dubái), internacionales y saludables, mini roscas y alto nivel, con el costo de cada una y su modelo de negocio.',
        descripcionLarga: 'Parte de la masa y la costra del taller de Rosca de Reyes de Endulcora. Cada fórmula trae ingredientes en gramos, procedimiento paso a paso, tip del chef, vida útil y su costo con precio sugerido de venta.\n\nIncluye un capítulo de negocio: cómo vender 30 roscas en preventa, la mezcla de roscas clásicas y de tendencia que más deja, calendario de venta del 1 de diciembre a la Candelaria, empaque y etiqueta.\n\nSolo PDF de 114 páginas con fotos a color. Se descarga al confirmar el pago.',
        bullets: ['55 fórmulas con foto', 'Costo y precio sugerido de cada rosca', 'Capítulo de modelo de negocio: preventa de 30 roscas', 'Calendario de venta, empaque y etiqueta', 'Solo PDF (114 páginas)'],
      },
      {
        flag: '_migEbookTrufas', titulo: 'Trufas', carpetaSeed: 'trufas', apartado: 'panaderia',
        pdf: 'Trufas_Endulcora.pdf', portada: 'Portada_Foto.jpg',
        subtitulo: 'Para venta · 55 fórmulas + modelo de negocio',
        descripcionCorta: '55 trufas para vender: clásicas, navideñas y con licor, de tendencia (como la Dubái), mexicanas y del mundo, y formatos de alto nivel, con el costo de cada una y su modelo de negocio.',
        descripcionLarga: 'Parte de la ganache, el boleado y la cobertura del taller de Trufas Navideñas de Endulcora. Cada fórmula trae ingredientes en gramos, procedimiento paso a paso, tip del chef, vida útil y su costo con precio sugerido de venta.\n\nIncluye un capítulo de negocio: cómo vender 40 cajas de regalo, la mezcla de sabores clásicos y de tendencia que más deja, calendario de venta de todo el año, empaque y etiqueta.\n\nSolo PDF con fotos a color. Se descarga al confirmar el pago.',
        bullets: ['55 fórmulas con foto', 'Costo y precio sugerido de cada trufa', 'Capítulo de modelo de negocio: 40 cajas de regalo', 'Calendario de venta, empaque y etiqueta', 'Solo PDF'],
      },
      {
        flag: '_migEbookPostresSaludables', titulo: 'Postres Saludables', carpetaSeed: 'postres-saludables', apartado: 'especiales',
        pdf: 'Postres_Saludables_Endulcora.pdf', portada: 'Portada_Foto.jpg',
        subtitulo: '51 recetas + guía técnica + modelo de negocio',
        descripcionCorta: '51 recetas con menos azúcar refinada y harinas integrales + guía técnica + modelo de negocio.',
        descripcionLarga: '51 postres con menos azúcar refinada y harinas integrales, con guía técnica para sustituir ingredientes sin perder sabor ni textura, y un capítulo de modelo de negocio para venderlos.\n\nSolo PDF de 71 páginas con fotos a color. Se descarga al confirmar el pago: descárgalo y guárdalo.',
        bullets: ['51 recetas con foto', 'Menos azúcar refinada y harinas integrales', 'Guía técnica de sustitutos', 'Capítulo de modelo de negocio', 'Solo PDF (71 páginas)'],
      },
    ];
    for (const e of EBOOKS_SOLO_PDF) {
      if (data[e.flag]) continue;
      const SEED_DIR = path.join(__dirname, '..', 'seed-archivos', e.carpetaSeed);
      if (!fs.existsSync(path.join(SEED_DIR, e.pdf))) continue;
      data[e.flag] = true;
      changed = true;
      if (data.products.some((x) => x.categoria === 'ebook' && x.titulo === e.titulo)) continue;
      const item = {
        id: nextId(data.products), orden: data.products.length, categoria: 'ebook', etiqueta: 'Nuevo', destacado: '',
        titulo: e.titulo, subtitulo: e.subtitulo, descripcionCorta: e.descripcionCorta, descripcionLarga: e.descripcionLarga,
        bullets: e.bullets, precio: '150', precioAnterior: '', precioMembresia: '', boton: 'Comprar eBook',
        imagen: '', galeria: [], archivo: '', archivoNombre: '', slug: '', productosRelacionados: [],
        esPaquete: false, ocultoEnCatalogo: false, apartado: e.apartado,
      };
      item.slug = slugUnico(e.titulo, data.products, item.id);
      const destinoPdf = `${crypto.randomUUID()}.pdf`;
      fs.copyFileSync(path.join(SEED_DIR, e.pdf), path.join(UPLOAD_DIR, destinoPdf));
      item.archivo = `/uploads/${destinoPdf}`;
      item.archivoNombre = e.pdf;
      if (fs.existsSync(path.join(SEED_DIR, e.portada))) {
        const destinoImg = `${crypto.randomUUID()}${path.extname(e.portada)}`;
        fs.copyFileSync(path.join(SEED_DIR, e.portada), path.join(UPLOAD_DIR, destinoImg));
        item.imagen = `/uploads/${destinoImg}`;
      }
      data.products.push(item);
    }
    // 23 dic 2026: PDF de eBooks corregidos (crédito solo del Chef Luis y
    // WhatsApp 55 7593 3916). Se sobrescribe una vez el archivo que sirve la
    // web, emparejado por nombre de archivo (solo si el nombre es único).
    // 25 dic 2026: tres eBooks sin las notas internas de diseño («Llamada
    // visual», «Fotografía pendiente», «Espacio para fotografía»).
    if (!data._migEbooksNotas25dic) {
      const NUEVOS = ['reposteria-para-diabeticos/Endulcora_Reposteria_Diabeticos_eBook.pdf', 'galletas-tipo-new-york/Endulcora_Galletas_NY_eBook.pdf', 'roles-gourmet/Endulcora_Roles_Gourmet_eBook.pdf'];
      for (const rel of NUEVOS) {
        const origen = path.join(__dirname, '..', 'seed-archivos', rel);
        const prod = (data.products || []).filter((p) => p.archivoNombre === path.basename(rel) && String(p.archivo || '').startsWith('/uploads/'));
        if (fs.existsSync(origen) && prod.length === 1) {
          try { fs.copyFileSync(origen, path.join(UPLOAD_DIR, path.basename(prod[0].archivo))); } catch (err) { console.error('[migración] notas 25 dic', rel, err.message); }
        }
      }
      data._migEbooksNotas25dic = true;
      changed = true;
    }
    // 25 dic 2026: Velas Comestibles versión 2027 (mezcla nueva). Se
    // sobrescribe el PDF que sirve la web, la ficha dice «Versión 2027» y se
    // pone la portada nueva.
    if (!data._migVelas2027) {
      const DIR = path.join(__dirname, '..', 'seed-archivos', 'velas-comestibles');
      const prod = (data.products || []).filter((p) => p.archivoNombre === 'Velas_Comestibles_Endulcora.pdf' && String(p.archivo || '').startsWith('/uploads/'));
      if (prod.length === 1) {
        try {
          fs.copyFileSync(path.join(DIR, 'Velas_Comestibles_Endulcora.pdf'), path.join(UPLOAD_DIR, path.basename(prod[0].archivo)));
          prod[0].etiqueta = 'VERSIÓN 2027';
          if (fs.existsSync(path.join(DIR, 'portada_2027.jpg'))) {
            const img = `${crypto.randomUUID()}.jpg`;
            fs.copyFileSync(path.join(DIR, 'portada_2027.jpg'), path.join(UPLOAD_DIR, img));
            prod[0].imagen = `/uploads/${img}`;
          }
        } catch (err) { console.error('[migración] Velas 2027', err.message); }
      }
      data._migVelas2027 = true;
      changed = true;
    }
    if (!data._migVelasCorregido23dic) {
      const origen = path.join(__dirname, '..', 'seed-archivos', 'velas-comestibles', 'Velas_Comestibles_Endulcora.pdf');
      const prod = (data.products || []).filter((p) => p.archivoNombre === 'Velas_Comestibles_Endulcora.pdf' && String(p.archivo || '').startsWith('/uploads/'));
      if (fs.existsSync(origen) && prod.length === 1) {
        try { fs.copyFileSync(origen, path.join(UPLOAD_DIR, path.basename(prod[0].archivo))); } catch (err) { console.error('[migración] Velas', err.message); }
      }
      data._migVelasCorregido23dic = true;
      changed = true;
    }
    if (!data._migEbooksCorregidos23dic) {
      const CORREGIDOS = ["aguas-michoacanas/EBOOK_AGUAS_MICHOACANAS_Endulcora.pdf", "barbacoa/Endulcora_Barbacoa_eBook.pdf", "bomboneria/Bomboneria_Endulcora.pdf", "cake-roll/Cake_Roll_Endulcora.pdf", "cena-navidena/Cena_Navidena_Endulcora.pdf", "cheesecakes-horneados/Cheesecakes_Horneados_Endulcora.pdf", "cocina-argentina/Cocina_Argentina_Endulcora.pdf", "cocina-espanola/Endulcora_Cocina_Espanola_eBook.pdf", "cocteleria-de-barrio/Cocteleria_de_Barrio_Endulcora.pdf", "cocteleria-mexicana/Endulcora_Cocteleria_Mexicana_eBook.pdf", "crepas/Crepas_Endulcora.pdf", "dulces-mexicanos-tradicionales/Endulcora_Dulces_Mexicanos_Tradicionales_eBook.pdf", "empanadas-argentinas/Empanadas_Argentinas_Endulcora.pdf", "fresas-cubiertas/Endulcora_Fresas_Cubiertas_eBook.pdf", "galletas-decoradas/EBOOK_GALLETAS_DECORADAS_Endulcora.pdf", "galletas-tipo-new-york/Endulcora_Galletas_NY_eBook.pdf", "galleteria-fina/Galleteria_Fina_Endulcora.pdf", "gomas-y-gomitas/EBOOK_GOMAS_Y_GOMITAS_Endulcora.pdf", "la-cosecha-de-otono/EBOOK_LA_COSECHA_DE_OTONO_Endulcora.pdf", "macarons/Endulcora_Macarons_eBook.pdf", "masa-madre/Endulcora_Masa_Madre_eBook.pdf", "nogada-de-autor/Endulcora_Nogada_de_Autor_eBook.pdf", "palomitas-gourmet-de-autor/Endulcora_Palomitas_Gourmet_de_Autor_eBook.pdf", "pan-de-muerto-gourmet/EBOOK_PAN_DE_MUERTO_GOURMET_Endulcora.pdf", "pan-de-muerto/Endulcora_Pan_de_Muerto_eBook.pdf", "panaderia-mexicana-salada/Endulcora_Panaderia_Mexicana_Salada_eBook.pdf", "panes-laminados/Panes_Laminados_Endulcora.pdf", "panques-pound-cakes-gourmet/Endulcora_Panques_Pound_Cakes_Gourmet_eBook.pdf", "pasteleria-basica/Endulcora_Pasteleria_Basica_eBook.pdf", "pasteleria-cientifica-diabeticos/EBOOK_PASTELERIA_CIENTIFICA_DIABETICOS_Endulcora.pdf", "pavos-navidenos/Pavos_Navidenos_Endulcora.pdf", "pays-y-tartas/Pays_y_Tartas_Endulcora.pdf", "pizza/Endulcora_Pizza_eBook.pdf", "postres-en-vaso/Endulcora_Postres_en_Vaso_eBook.pdf", "postres-navidenos/Postres_Navidenos_Endulcora.pdf", "pumpkin-spice/EBOOK_PUMPKIN_SPICE_Endulcora.pdf", "recetarios-masterclass/Endulcora_Recetario_MasterClass_Galletas_NY.pdf", "reposteria-para-diabeticos/Endulcora_Reposteria_Diabeticos_eBook.pdf", "roles-gourmet/Endulcora_Roles_Gourmet_eBook.pdf", "rosca-de-reyes/Rosca_de_Reyes_Endulcora.pdf", "sushi/Endulcora_Sushi_eBook.pdf", "tablas-charcuteria/Endulcora_Tablas_de_Charcuteria_eBook.pdf", "tacos-de-canasta/Endulcora_Tacos_de_Canasta_eBook.pdf", "tamales-oaxaquenos/Endulcora_Tamales_Oaxaquenos_eBook.pdf", "tamales-regionales/Endulcora_Tamales_Regionales_eBook.pdf", "tiramisu-douyin/Endulcora_Tiramisu_Douyin_eBook.pdf", "trufas/Trufas_Endulcora.pdf", "velas-comestibles/Endulcora_Velas_Comestibles_eBook.pdf"];
      const ebooks = (data.products || []).filter((p) => p.archivo && String(p.archivo).startsWith('/uploads/'));
      for (const rel of CORREGIDOS) {
        const origen = path.join(__dirname, '..', 'seed-archivos', rel);
        if (!fs.existsSync(origen)) continue;
        const nombre = path.basename(rel);
        const coinciden = ebooks.filter((p) => p.archivoNombre === nombre);
        if (coinciden.length !== 1) { console.log('[migración] eBook corregido sin pareja única:', rel, coinciden.length); continue; }
        try { fs.copyFileSync(origen, path.join(UPLOAD_DIR, path.basename(coinciden[0].archivo))); }
        catch (err) { console.error('[migración] no se pudo reemplazar', rel, err.message); }
      }
      data._migEbooksCorregidos23dic = true;
      changed = true;
    }
    // Desde el 18 dic 2026 los eBooks son solo PDF + modelo de negocio: se
    // quitan de las fichas las menciones al anexo Excel y a la app.
    if (!data._migFichasSinAnexos) {
      const RE = /anexo|excel|\bapp\b|aplicaci[oó]n|hoja de c[aá]lculo/i;
      (data.products || []).forEach((p) => {
        if (p.categoria !== 'ebook' || p.esPaquete) return;
        if (Array.isArray(p.bullets)) p.bullets = p.bullets.filter((b) => !RE.test(String(b)));
        ['descripcionCorta', 'descripcionLarga', 'subtitulo'].forEach((k) => {
          if (typeof p[k] !== 'string' || !RE.test(p[k])) return;
          p[k] = p[k].split(/(?<=[.!?])\s+|\n/).filter((f) => !RE.test(f)).join(' ').trim();
        });
      });
      data._migFichasSinAnexos = true;
      changed = true;
    }
    // Portadas con fotografia real del platillo/bebida, para reemplazar la
    // caratula generica (autogenerada de la primera pagina del PDF) cuando
    // el cliente manda fotos profesionales. Corre una sola vez por producto
    // y no depende de si la familia ya existia o se acaba de crear arriba.
    const PORTADAS_REALES = [
      { slug: 'panques-y-pound-cakes-gourmet', carpetaSeed: 'panques-pound-cakes-gourmet', archivo: 'Portada_Foto.jpeg' },
      { slug: 'cocteleria-mexicana', carpetaSeed: 'cocteleria-mexicana', archivo: 'Portada_Foto.jpeg' },
      { slug: 'cocteleria-de-barrio', carpetaSeed: 'cocteleria-de-barrio', archivo: 'Portada_Foto.jpg' },
      { slug: 'cake-roll', carpetaSeed: 'cake-roll', archivo: 'Portada_Foto.jpg' },
      { slug: 'dulces-mexicanos-tradicionales', carpetaSeed: 'dulces-mexicanos-tradicionales', archivo: 'Portada_Foto.jpeg' },
      { slug: 'tacos-de-canasta', carpetaSeed: 'tacos-de-canasta', archivo: 'Portada_Foto.jpeg' },
      { slug: 'palomitas-gourmet-de-autor', carpetaSeed: 'palomitas-gourmet-de-autor', archivo: 'Portada_Foto.jpeg' },
      { slug: 'tiramisu-douyin', carpetaSeed: 'tiramisu-douyin', archivo: 'Portada_Foto.jpeg' },
      { slug: 'pasteleria-basica', carpetaSeed: 'pasteleria-basica', archivo: 'Portada_Foto.jpg' },
      { slug: 'pan-de-muerto', carpetaSeed: 'pan-de-muerto', archivo: 'Portada_Foto.jpg' },
      { slug: 'masa-madre', carpetaSeed: 'masa-madre', archivo: 'Portada_Foto.jpg' },
      { slug: 'postres-en-vaso', carpetaSeed: 'postres-en-vaso', archivo: 'Portada_Foto.jpg' },
      { slug: 'sushi', carpetaSeed: 'sushi', archivo: 'Portada_Foto.jpg' },
      { slug: 'tablas-de-charcuteria', carpetaSeed: 'tablas-charcuteria', archivo: 'Portada_Foto.jpg' },
      { slug: 'fresas-cubiertas', carpetaSeed: 'fresas-cubiertas', archivo: 'Portada_Foto.jpg' },
      { slug: 'barbacoa', carpetaSeed: 'barbacoa', archivo: 'Portada_Foto.jpg' },
      { slug: 'aguas-michoacanas', carpetaSeed: 'aguas-michoacanas', archivo: 'Portada_Foto.jpg' },
      { slug: 'galletas-decoradas', carpetaSeed: 'galletas-decoradas', archivo: 'Portada_Foto.jpg' },
      { slug: 'gomas-y-gomitas', carpetaSeed: 'gomas-y-gomitas', archivo: 'Portada_Foto.jpg' },
      { slug: 'pan-de-muerto-gourmet', carpetaSeed: 'pan-de-muerto-gourmet', archivo: 'Portada_Foto.jpg' },
      { slug: 'pasteleria-cientifica-para-diabeticos', carpetaSeed: 'pasteleria-cientifica-diabeticos', archivo: 'Portada_Foto.jpg' },
    ];
    for (const p of PORTADAS_REALES) {
      const flag = `_migPortadaReal_${p.slug}`;
      if (data[flag]) continue;
      data[flag] = true;
      changed = true;
      const producto = data.products.find((x) => x.slug === p.slug);
      if (!producto) continue;
      const origen = path.join(__dirname, '..', 'seed-archivos', p.carpetaSeed, p.archivo);
      if (!fs.existsSync(origen)) continue;
      const anteriorImagen = producto.imagen;
      const destino = `${crypto.randomUUID()}${path.extname(p.archivo)}`;
      fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
      producto.imagen = `/uploads/${destino}`;
      if (typeof anteriorImagen === 'string' && anteriorImagen.startsWith('/uploads/')) {
        fs.unlink(path.join(UPLOAD_DIR, path.basename(anteriorImagen)), () => {});
      }
    }
    // Completa el archivo del "paquete completo" de familias que ya se
    // crearon antes de que existiera archivos.paquete en la config de
    // arriba (para no dejarlo sin descarga). Si el producto ya tiene un
    // archivo, no lo pisa.
    for (const familia of FAMILIAS_A_DESGLOSAR) {
      if (!familia.archivos.paquete) continue;
      const paquete = data.products.find((p) => p.titulo === `${familia.tituloBase} · Paquete completo`);
      if (!paquete || paquete.archivo) continue;
      const origen = path.join(__dirname, '..', 'seed-archivos', familia.carpetaSeed, familia.archivos.paquete);
      if (!fs.existsSync(origen)) continue;
      const destino = `${crypto.randomUUID()}${path.extname(familia.archivos.paquete)}`;
      fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
      paquete.archivo = `/uploads/${destino}`;
      paquete.archivoNombre = familia.archivos.paquete;
      changed = true;
    }
    // Pone la foto de portada (seed-archivos/<carpeta>/portada.jpg) al eBook
    // principal de cada familia, si todavia no tiene una. No pisa una
    // portada que ya se haya subido a mano desde /admin.
    for (const familia of FAMILIAS_A_DESGLOSAR) {
      const ebookPrincipal = data.products.find((p) => p.titulo === familia.tituloBase);
      if (!ebookPrincipal || ebookPrincipal.imagen) continue;
      const origen = path.join(__dirname, '..', 'seed-archivos', familia.carpetaSeed, 'portada.jpg');
      if (!fs.existsSync(origen)) continue;
      const destino = `${crypto.randomUUID()}.jpg`;
      fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
      ebookPrincipal.imagen = `/uploads/${destino}`;
      changed = true;
    }
    // Corrige el enlace del "paquete completo" en la pagina del eBook de
    // Velas Comestibles: por un producto duplicado que ya existia de antes
    // (mismo nombre, distinto id), la migracion original engancho el
    // paquete equivocado (uno que solo entrega el PDF del eBook) en vez
    // del paquete real (el que entrega los 3 archivos en un ZIP).
    if (!data._fixVelasComestiblesPaqueteLink) {
      const ebookVelas = data.products.find((p) => p.slug === 'velas-comestibles');
      const paqueteReal = data.products.find((p) => p.slug === 'velas-comestibles-paquete-completo');
      if (ebookVelas && paqueteReal) {
        const limpios = ebookVelas.productosRelacionados.filter((id) => id !== 1);
        if (!limpios.includes(paqueteReal.id)) limpios.push(paqueteReal.id);
        ebookVelas.productosRelacionados = limpios;
        data._fixVelasComestiblesPaqueteLink = true;
        changed = true;
      }
    }
    // Consolida los duplicados: Velas Comestibles, Galletas Tipo New York,
    // Reposteria para Diabeticos y Roles Gourmet ya tenian, desde antes de
    // este trabajo, su propio eBook/Anexo/App con foto y contenido real.
    // Se copia ese contenido (foto, textos, bullets) a los productos nuevos
    // y se borran los viejos, incluyendo el slug (para no perder el enlace
    // publico que ya existia). No se toca el archivo descargable del
    // producto nuevo (ya tiene el suyo propio) ni se borra la foto (ahora
    // la usa el producto nuevo).
    const CONSOLIDACIONES = [
      {
        pares: [
          { viejoSlug: 'velas-comestibles-paquete', nuevoSlug: 'velas-comestibles' },
          { viejoSlug: 'costeo-de-velas-comestibles-excel', nuevoSlug: 'anexo-excel-velas-comestibles' },
          { viejoSlug: 'calculadora-velas-comestibles-app', nuevoSlug: 'app-velas-comestibles' },
        ],
        paquete: { slug: 'velas-comestibles-paquete-completo', precio: '149', boton: 'Comprar paquete completo' },
      },
      {
        pares: [
          { viejoSlug: 'galletas-tipo-new-york', nuevoSlug: 'galletas-tipo-new-york-2' },
          { viejoSlug: 'costeo-de-galletas-tipo-new-york-excel', nuevoSlug: 'anexo-excel-galletas-tipo-new-york' },
          { viejoSlug: 'calculadora-galletas-tipo-new-york-app', nuevoSlug: 'app-galletas-tipo-new-york' },
        ],
      },
      {
        pares: [
          { viejoSlug: 'reposteria-para-diabeticos', nuevoSlug: 'reposteria-para-diabeticos-2' },
          { viejoSlug: 'costeo-de-reposteria-para-diabeticos-excel', nuevoSlug: 'anexo-excel-reposteria-para-diabeticos' },
          { viejoSlug: 'calculadora-reposteria-para-diabeticos-app', nuevoSlug: 'app-reposteria-para-diabeticos' },
        ],
      },
    ];
    if (!data._migConsolidaDuplicados) {
      let algoCambio = false;
      for (const c of CONSOLIDACIONES) {
        for (const par of c.pares) {
          const viejo = data.products.find((p) => p.slug === par.viejoSlug);
          const nuevo = data.products.find((p) => p.slug === par.nuevoSlug);
          if (!viejo || !nuevo) continue;
          nuevo.etiqueta = viejo.etiqueta || nuevo.etiqueta;
          nuevo.destacado = viejo.destacado || nuevo.destacado;
          nuevo.subtitulo = viejo.subtitulo || nuevo.subtitulo;
          nuevo.bullets = viejo.bullets && viejo.bullets.length ? viejo.bullets : nuevo.bullets;
          nuevo.descripcionCorta = viejo.descripcionCorta || nuevo.descripcionCorta;
          nuevo.descripcionLarga = viejo.descripcionLarga || nuevo.descripcionLarga;
          nuevo.imagen = viejo.imagen || nuevo.imagen;
          if (typeof viejo.archivo === 'string' && viejo.archivo.startsWith('/uploads/')) {
            fs.unlink(path.join(UPLOAD_DIR, path.basename(viejo.archivo)), () => {});
          }
          nuevo.slug = par.viejoSlug;
          data.products = data.products.filter((p) => p.id !== viejo.id);
          algoCambio = true;
        }
        if (c.paquete) {
          const paquete = data.products.find((p) => p.slug === c.paquete.slug);
          if (paquete) {
            paquete.precio = c.paquete.precio;
            paquete.boton = c.paquete.boton;
            paquete.ocultoEnCatalogo = true;
            paquete.productosRelacionados = [];
            paquete.precioAnterior = '';
            algoCambio = true;
          }
        }
      }
      if (algoCambio) {
        data._migConsolidaDuplicados = true;
        changed = true;
      }
    }
    // El negocio dejo de vender recetarios: de ahora en adelante todo se
    // vende como eBooks con anexos. Borra todos los productos de categoria
    // "recetario" (confirmado que ninguno tenia ventas previas). Corre una
    // sola vez.
    if (!data._migBorraRecetarios) {
      const recetarios = data.products.filter((p) => p.categoria === 'recetario');
      recetarios.forEach((p) => {
        if (typeof p.imagen === 'string' && p.imagen.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(p.imagen)), () => {});
        }
        if (typeof p.archivo === 'string' && p.archivo.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(p.archivo)), () => {});
        }
      });
      if (recetarios.length) {
        data.products = data.products.filter((p) => p.categoria !== 'recetario');
      }
      data._migBorraRecetarios = true;
      changed = true;
    }
    // 'Panque de Elote Especial' nunca tuvo eBook real (solo una linea de
    // descripcion). Se oculta del catalogo hasta que exista el archivo —
    // no se borra, para no perder el producto si se retoma despues. Corre
    // una sola vez (si el admin lo vuelve a mostrar a mano, no se le pisa).
    if (!data._migOcultaPanqueDeEloteEspecial) {
      const panque = data.products.find((p) => p.slug === 'panque-de-elote-especial');
      if (panque) panque.ocultoEnCatalogo = true;
      data._migOcultaPanqueDeEloteEspecial = true;
      changed = true;
    }
    // 'Costos, Merma y Precios' (calculadora generica, no de una receta en
    // particular) ya no aplica: se descontinua y se borra del catalogo.
    // Corre una sola vez.
    if (!data._migBorraCostosMermaYPrecios) {
      const costosGenerico = data.products.find((p) => p.slug === 'costos-merma-y-precios');
      if (costosGenerico) {
        if (typeof costosGenerico.imagen === 'string' && costosGenerico.imagen.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(costosGenerico.imagen)), () => {});
        }
        if (typeof costosGenerico.archivo === 'string' && costosGenerico.archivo.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(costosGenerico.archivo)), () => {});
        }
        data.products = data.products.filter((p) => p.id !== costosGenerico.id);
      }
      data._migBorraCostosMermaYPrecios = true;
      changed = true;
    }
    // 'Oficios Dulces Vol. I + II' era un paquete que iba a combinar Velas
    // Comestibles + Galletas Estilo Nueva York, pero Galletas Estilo Nueva
    // York nunca tuvo su propio Anexo Excel ni App (esos archivos no
    // existen), asi que el paquete no se puede armar como estaba descrito.
    // Se descontinua y se borra del catalogo. Corre una sola vez.
    if (!data._migBorraOficiosDulces) {
      const oficiosDulces = data.products.find((p) => p.slug === 'oficios-dulces-vol-i-ii');
      if (oficiosDulces) {
        if (typeof oficiosDulces.imagen === 'string' && oficiosDulces.imagen.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(oficiosDulces.imagen)), () => {});
        }
        if (typeof oficiosDulces.archivo === 'string' && oficiosDulces.archivo.startsWith('/uploads/')) {
          fs.unlink(path.join(UPLOAD_DIR, path.basename(oficiosDulces.archivo)), () => {});
        }
        data.products = data.products.filter((p) => p.id !== oficiosDulces.id);
      }
      data._migBorraOficiosDulces = true;
      changed = true;
    }
    // El aviso de privacidad no decia nada sobre compartir datos con Levent
    // (la matriz) y las demas marcas del grupo, algo necesario ahora que se
    // arma una base de datos general para campanas y analisis compartidos.
    // Solo se actualiza si nadie lo edito a mano desde el admin (sigue igual
    // al texto viejo por defecto); si ya lo cambiaron, se deja como esta.
    if (!data._migAvisoPrivacidadLevent) {
      const textoViejo =
        'Endulcora · Estudio Gastronómico, con domicilio en Ciudad de México, es responsable del tratamiento de tus datos personales.\n\nQué recabamos. Nombre, correo electrónico y teléfono, y los datos de facturación cuando los solicitas.\n\nPara qué. Entregar tus compras digitales, darte acceso a tus cursos, emitir comprobantes y avisarte de nuevas publicaciones. No vendemos ni compartimos tus datos con terceros ajenos a estos fines.\n\nTus derechos ARCO. Puedes acceder, rectificar, cancelar u oponerte al uso de tus datos escribiendo a nuestro WhatsApp. Respondemos en un máximo de 20 días hábiles.';
      if (data.content.legal_privacidad === textoViejo) {
        data.content.legal_privacidad = DEFAULT_CONTENT.legal_privacidad;
      }
      data._migAvisoPrivacidadLevent = true;
      changed = true;
    }
    // Suma a la lista de campañas de correo masivo (contactosCampana) todos
    // los registros que ya existian antes de que esto se conectara: talleres
    // y QR que aceptaron promociones, y todos los suscriptores del correo.
    // Corre una sola vez; de ahi en adelante cada formulario se suma solo.
    if (!data._migBackfillContactosCampana) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (i.aceptaPromociones) upsertContactoCampana(data, { email: i.correo, nombre: i.nombre, telefono: i.whatsapp });
      });
      (data.registrosQr || []).forEach((r) => {
        if (r.aceptaPromociones) upsertContactoCampana(data, { email: r.correo, nombre: r.nombre, telefono: r.whatsapp });
      });
      (data.subscribers || []).forEach((s) => {
        upsertContactoCampana(data, { email: s.email });
      });
      data._migBackfillContactosCampana = true;
      changed = true;
    }
    // Segunda pasada: tambien suma a la lista de campañas todas las cuentas
    // de clientes ya existentes (registro separado del anterior porque se
    // decidio despues incluirlas tambien).
    if (!data._migBackfillContactosCampanaUsuarios) {
      (data.users || []).forEach((u) => {
        upsertContactoCampana(data, { email: u.email, nombre: u.nombre, telefono: u.telefono });
      });
      data._migBackfillContactosCampanaUsuarios = true;
      changed = true;
    }
    // Tercera pasada: suma tambien a quien compro pagando como invitado
    // (sin crear cuenta, solo dejo su correo al pagar) — sin esto esos
    // clientes reales se quedaban fuera de toda lista.
    if (!data._migBackfillContactosCampanaPedidos) {
      (data.orders || []).forEach((o) => {
        if (o.estado === 'aprobado' && o.email) upsertContactoCampana(data, { email: o.email });
      });
      data._migBackfillContactosCampanaPedidos = true;
      changed = true;
    }
    // Repite la pasada para las compras pagadas despues de la primera (antes
    // de que updateOrder sumara al comprador a la lista).
    if (!data._migBackfillContactosCampanaPedidos2) {
      (data.orders || []).forEach((o) => {
        if (o.estado === 'aprobado' && o.email) upsertContactoCampana(data, { email: o.email });
      });
      data._migBackfillContactosCampanaPedidos2 = true;
      changed = true;
    }
    // Curso de Masa Madre (presencial, 5 sesiones): oferta de la clase
    // gratis en sala. precioMembresia vacio = sin rebaja para miembros,
    // pendiente de que direccion lo confirme; se puede editar despues desde
    // /admin > Cursos sin tocar codigo.
    if (!data._migCursoMasaMadre) {
      data.cursos.push({
        id: nextId(data.cursos),
        orden: data.cursos.length,
        modalidad: 'Presencial · 5 sesiones / 20 h (lunes a viernes)',
        titulo: 'Curso de Masa Madre',
        descripcion: 'Fermentación y panadería a fondo, de la creación del starter al horneado. Cupo de 8 a 15 personas.',
        precio: '5000',
        precioMembresia: '',
      });
      data._migCursoMasaMadre = true;
      changed = true;
    }
    // ZIP de los paquetes completos que se crearon sin archivo (la familia se
    // desgloso solo con eBook + Anexo + App): sin esto se ofrecian en la
    // pagina del eBook pero no habia nada que entregar. Solo se pone si el
    // paquete no tiene ya un archivo que funcione (no pisa uno subido en /admin).
    if (!data._migZipsPaquetesFaltantes) {
      const PAQUETES_SIN_ZIP = [
        { tituloBase: 'Aguas Michoacanas', carpetaSeed: 'aguas-michoacanas' },
        { tituloBase: 'Galletas Decoradas', carpetaSeed: 'galletas-decoradas' },
        { tituloBase: 'Gomas y Gomitas', carpetaSeed: 'gomas-y-gomitas' },
        { tituloBase: 'Pan de Muerto Gourmet', carpetaSeed: 'pan-de-muerto-gourmet' },
        { tituloBase: 'Pastelería Científica para Diabéticos', carpetaSeed: 'pasteleria-cientifica-diabeticos' },
      ];
      PAQUETES_SIN_ZIP.forEach(({ tituloBase, carpetaSeed }) => {
        const paquete = data.products.find((p) => p.esPaquete && p.titulo === `${tituloBase} · Paquete completo`);
        if (!paquete) return;
        const actual = paquete.archivo ? path.join(UPLOAD_DIR, path.basename(paquete.archivo)) : '';
        if (actual && fs.existsSync(actual)) return;
        const origen = path.join(__dirname, '..', 'seed-archivos', carpetaSeed, 'Paquete_Completo.zip');
        if (!fs.existsSync(origen)) return;
        const destino = `${crypto.randomUUID()}.zip`;
        fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
        paquete.archivo = `/uploads/${destino}`;
        paquete.archivoNombre = `${tituloBase} - Paquete completo.zip`;
      });
      data._migZipsPaquetesFaltantes = true;
      changed = true;
    }
    // Correos automaticos de la masterclass: solo para masterclasses desde
    // el dia en que se publican (no le llegan de golpe a registrados de
    // clases que ya pasaron).
    if (!data.content.masterclass_correos_desde) {
      data.content.masterclass_correos_desde = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
      changed = true;
    }
    // Recetario de Pan de Muerto (suelto): oferta de la clase gratis en
    // sala. Oculto del catalogo general porque solo se ofrece ahi; el PDF
    // se sube despues desde /admin > Productos cuando este listo.
    if (!data._migRecetarioPanDeMuerto) {
      const item = {
        id: nextId(data.products),
        orden: data.products.length,
        categoria: 'recetario',
        etiqueta: '',
        destacado: '',
        titulo: 'Recetario Pan de Muerto',
        subtitulo: '',
        descripcionCorta: 'El recetario completo de la clase de Pan de Muerto, en PDF.',
        descripcionLarga: '',
        bullets: [],
        precio: '100',
        precioAnterior: '',
        precioMembresia: '',
        boton: 'Comprar recetario',
        imagen: '',
        galeria: [],
        archivo: '',
        archivoNombre: '',
        slug: '',
        productosRelacionados: [],
        esPaquete: false,
        ocultoEnCatalogo: true,
      };
      item.slug = slugUnico(item.titulo, data.products, item.id);
      data.products.push(item);
      data._migRecetarioPanDeMuerto = true;
      changed = true;
    }
    // PDF del Recetario Pan de Muerto (oferta de la clase gratis), que se
    // creo sin archivo: es el mismo PDF del eBook Pan de Muerto que mando el
    // equipo. No pisa un archivo que ya se haya subido en /admin.
    if (!data._migArchivoRecetarioPanDeMuerto) {
      const recetario = data.products.find((p) => p.titulo === 'Recetario Pan de Muerto' && p.categoria === 'recetario');
      const actual = recetario && recetario.archivo ? path.join(UPLOAD_DIR, path.basename(recetario.archivo)) : '';
      const origen = path.join(__dirname, '..', 'seed-archivos', 'pan-de-muerto', 'Endulcora_Pan_de_Muerto_eBook.pdf');
      if (recetario && !(actual && fs.existsSync(actual)) && fs.existsSync(origen)) {
        const destino = `${crypto.randomUUID()}.pdf`;
        fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
        recetario.archivo = `/uploads/${destino}`;
        recetario.archivoNombre = 'Recetario Pan de Muerto - Endulcora.pdf';
      }
      data._migArchivoRecetarioPanDeMuerto = true;
      changed = true;
    }
    // Los registros de la clase gratis que ya existian (de antes de que se
    // guardara la fecha en cada uno) se marcan con la fecha configurada
    // actualmente, para no dejarlos sin fecha en el Excel agrupado.
    if (!data._migFechaRegistrosClaseGratis) {
      (data.registrosClaseGratis || []).forEach((r) => {
        if (!r.fecha) r.fecha = data.content.clasegratis_fecha || '';
      });
      data._migFechaRegistrosClaseGratis = true;
      changed = true;
    }
    // Acceso anticipado de la master class (ver src/accesoAnticipado.js):
    // vacio en todos los registros que ya existian.
    (data.registrosClaseGratis || []).forEach((r) => {
      if (typeof r.accesoEstado !== 'string') { r.accesoEstado = ''; changed = true; }
      if (typeof r.accesoTipo !== 'string') { r.accesoTipo = ''; changed = true; }
      if (r.accesoApartadoHasta === undefined) { r.accesoApartadoHasta = null; changed = true; }
      if (r.accesoOrderId === undefined) { r.accesoOrderId = null; changed = true; }
      if (r.accesoPagadoEn === undefined) { r.accesoPagadoEn = null; changed = true; }
      if (typeof r.accesoCorreoEnviado !== 'boolean') { r.accesoCorreoEnviado = false; changed = true; }
      if (typeof r.accesoPasoAOnline !== 'boolean') { r.accesoPasoAOnline = false; changed = true; }
      if (typeof r.accesoFueraDeZona !== 'boolean') { r.accesoFueraDeZona = false; changed = true; }
    });
    // Confirmacion de asistencia con tope de cupo (control de aforo de la
    // clase gratis, ver responderClaseGratis).
    if (!data._migConfirmacionClaseGratis) {
      (data.registrosClaseGratis || []).forEach((r) => {
        if (typeof r.confirmToken !== 'string' || !r.confirmToken) r.confirmToken = crypto.randomUUID();
        if (typeof r.confirmado !== 'boolean') r.confirmado = false;
        if (r.confirmadoEn === undefined) r.confirmadoEn = null;
        if (typeof r.enListaEspera !== 'boolean') r.enListaEspera = false;
        if (typeof r.correoConfirmarEnviado !== 'boolean') r.correoConfirmarEnviado = false;
        if (typeof r.recordatorio2diasClaseEnviado !== 'boolean') r.recordatorio2diasClaseEnviado = false;
        if (typeof r.recordatorioMismoDiaClaseEnviado !== 'boolean') r.recordatorioMismoDiaClaseEnviado = false;
      });
      data._migConfirmacionClaseGratis = true;
      changed = true;
    }
    // "Modo carrera": el correo ahora trae dos botones (Sí/No) en vez de uno
    // solo, y a quien contesta Sí con lugar se le asigna un numero de
    // inscrito (se reinicia por horario). Quien ya habia quedado confirmado
    // con el flujo viejo se re-numera aqui mismo, en el orden en que se
    // confirmo, para no perder su lugar ya ganado.
    if (!data._migAsistenciaNumeroClaseGratis) {
      const contadorPorHorario = {};
      (data.registrosClaseGratis || [])
        .filter((r) => r.confirmado)
        .sort((a, b) => new Date(a.confirmadoEn || 0) - new Date(b.confirmadoEn || 0))
        .forEach((r) => {
          const clave = `${r.fecha}|||${r.horario}`;
          contadorPorHorario[clave] = (contadorPorHorario[clave] || 0) + 1;
          r.numeroInscrito = contadorPorHorario[clave];
          r.asistencia = 'si';
        });
      (data.registrosClaseGratis || []).forEach((r) => {
        if (typeof r.asistencia !== 'string') r.asistencia = '';
        if (r.numeroInscrito === undefined) r.numeroInscrito = null;
      });
      data._migAsistenciaNumeroClaseGratis = true;
      changed = true;
    }
    // Sube el precio de los ebooks ya existentes: $99 -> $200 el PDF
    // principal (lo que SI se ve en el catalogo), $149 -> $250 el paquete
    // completo (ebook + anexo, misma relacion que antes: PDF + $50). El
    // anexo Excel y la app HTML se quedan en $50 -- no cambian.
    if (!data._migPrecioEbooks200) {
      (data.products || []).forEach((p) => {
        if (p.categoria !== 'ebook') return;
        if (p.esPaquete) {
          p.precio = '250';
        } else if (!p.ocultoEnCatalogo) {
          p.precio = '200';
        }
      });
      data._migPrecioEbooks200 = true;
      changed = true;
    }
    // Divide el catalogo de eBooks en 4 apartados (ver APARTADOS_EBOOKS),
    // para que /ebooks deje de ser un solo listado largo. Asigna el
    // apartado por titulo exacto a los eBooks que ya existen; cualquier
    // eBook nuevo que se agregue despues se le asigna a mano desde /admin.
    if (!data._migApartadosEbooks) {
      const APARTADO_POR_TITULO = {
        'pan de muerto': 'panaderia',
        'pan de muerto gourmet': 'panaderia',
        'panqués y pound cakes gourmet': 'panaderia',
        'galletas decoradas': 'panaderia',
        'macarons': 'panaderia',
        'pastelería básica': 'panaderia',
        'masa madre': 'panaderia',
        'fresas cubiertas': 'panaderia',
        'galletas tipo new york': 'panaderia',
        'tamales oaxaqueños': 'mexicana',
        'tamales regionales': 'mexicana',
        'panadería mexicana salada': 'mexicana',
        'tacos de canasta': 'mexicana',
        'barbacoa': 'mexicana',
        'nogada de autor': 'mexicana',
        'aguas michoacanas': 'mexicana',
        'dulces mexicanos tradicionales': 'mexicana',
        'coctelería mexicana': 'mexicana',
        'tiramisú douyin': 'internacional',
        'cocina española': 'internacional',
        'pizza': 'internacional',
        'sushi': 'internacional',
        'palomitas gourmet de autor': 'especiales',
        'tablas de charcutería': 'especiales',
        'postres en vaso': 'especiales',
        'gomas y gomitas': 'especiales',
        'velas comestibles': 'especiales',
        'pastelería científica para diabéticos': 'especiales',
        'repostería para diabéticos': 'especiales',
      };
      (data.products || []).forEach((p) => {
        if (p.categoria !== 'ebook' || p.esPaquete || p.ocultoEnCatalogo) return;
        const apartado = APARTADO_POR_TITULO[(p.titulo || '').trim().toLowerCase()];
        if (apartado) p.apartado = apartado;
      });
      data._migApartadosEbooks = true;
      changed = true;
    }
    // Los apartados mismos pasan de una lista fija en el codigo a registros
    // de verdad en data.apartadosEbooks (administrables desde /admin: se
    // pueden crear nuevos o editar/borrar). Se siembran los mismos 4 slugs
    // que ya trae el campo "apartado" de cada eBook (ver migracion de
    // arriba), para no dejar huerfano a ninguno.
    if (!data._migApartadosEbooksCatalogo) {
      if (!data.apartadosEbooks.length) {
        data.apartadosEbooks = APARTADOS_EBOOKS_SEED.map((a, i) => ({ id: i + 1, orden: i, ...a }));
      }
      data._migApartadosEbooksCatalogo = true;
      changed = true;
    }
    if (!data._migRecordatorioHoyVideoEnVivo) {
      (data.registrosVideoEnVivo || []).forEach((r) => {
        if (typeof r.recordatorioHoyEnviado !== 'boolean') r.recordatorioHoyEnviado = false;
      });
      data._migRecordatorioHoyVideoEnVivo = true;
      changed = true;
    }
    // Primera vez que se agregan precio/anticipo/cupo/slug a los talleres
    // (para la futura pagina publica por slug y el cobro real): a las
    // sesiones y a las inscripciones que ya existian se les rellenan los
    // campos nuevos con valores neutros, sin inventar precios.
    if (!data._migCobroTalleres) {
      const slugsUsados = new Set();
      (data.sesionesTaller || []).forEach((s) => {
        if (!s.slug) {
          let base = slugificar(s.titulo) || 'taller';
          let slug = base;
          let n = 2;
          while (slugsUsados.has(slug)) { slug = `${base}-${n}`; n += 1; }
          s.slug = slug;
        }
        slugsUsados.add(s.slug);
        if (s.descripcion === undefined) s.descripcion = '';
        if (s.queAprendes === undefined) s.queAprendes = '';
        if (s.fotoUrl === undefined) s.fotoUrl = '';
        if (s.precioTotal === undefined) s.precioTotal = 0;
        if (s.anticipo === undefined) s.anticipo = 0;
        if (s.cupoMaximo === undefined) s.cupoMaximo = null;
        if (s.hojaSheets === undefined) s.hojaSheets = '';
      });
      (data.inscripcionesTaller || []).forEach((i) => {
        if (i.tipoPago === undefined) i.tipoPago = '';
        if (i.montoPagado === undefined) i.montoPagado = 0;
        if (i.saldo === undefined) i.saldo = null;
        if (i.estadoPago === undefined) i.estadoPago = 'pendiente';
        if (i.pagoId === undefined) i.pagoId = '';
        if (i.vencePendienteEn === undefined) i.vencePendienteEn = null;
      });
      data._migCobroTalleres = true;
      changed = true;
    }
    // Nombre de pestaña de Sheets por taller (Fase 4): vacio = se usa el
    // titulo tal cual al escribir en "Inscritos 2026".
    if (!data._migHojaSheetsTaller) {
      (data.sesionesTaller || []).forEach((s) => {
        if (s.hojaSheets === undefined) s.hojaSheets = '';
      });
      data._migHojaSheetsTaller = true;
      changed = true;
    }
    // Banderas de recordatorio y sincronizacion con Google Sheets (Fase 4):
    // a las inscripciones que ya existian se les rellenan en "no enviado /
    // no sincronizado todavia", nunca en true (no hay que inventar que ya
    // se les mando algo que en realidad nunca salio).
    if (!data._migRecordatoriosTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (i.recordatorio2diasEnviado === undefined) i.recordatorio2diasEnviado = false;
        if (i.recordatorioMismoDiaEnviado === undefined) i.recordatorioMismoDiaEnviado = false;
        if (i.sheetsSincronizado === undefined) i.sheetsSincronizado = false;
      });
      data._migRecordatoriosTaller = true;
      changed = true;
    }
    // Forma de pago real (Efectivo, Transferencia, Promoción...) para las
    // inscripciones que se registran a mano en /admin — las que ya
    // existian se quedan vacias (equivale a "fue por Mercado Pago").
    if (!data._migFormaPagoTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (i.formaPago === undefined) i.formaPago = '';
      });
      data._migFormaPagoTaller = true;
      changed = true;
    }
    // Ventas extra (portal de Lex, Fase 2): materiales, ebooks y membresia
    // que se le venden a un inscrito ademas de su taller.
    if (!data._migVentasExtraTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (!Array.isArray(i.ventasExtra)) i.ventasExtra = [];
      });
      data._migVentasExtraTaller = true;
      changed = true;
    }
    // Inscripciones del formulario con folio de anticipo que quedaron
    // "pendiente": cuentan como pagadas por transferencia (4 nov 2026).
    if (!data._migFolioPagadoTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (String(i.folioAnticipo || '').trim() && i.estadoPago !== 'pagado') {
          i.tipoPago = 'anticipo';
          i.estadoPago = 'pagado';
          i.montoPagado = parseFloat(String(i.montoAnticipo || '').replace(/[^0-9.]/g, '')) || 0;
          i.formaPago = 'Transferencia';
          const ses = (data.sesionesTaller || []).find((x) => x.id === i.sesionTallerId);
          i.saldo = precioTotalDeInscripcion(i, ses) ? Math.max(0, precioTotalDeInscripcion(i, ses) - i.montoPagado) : null;
        }
      });
      data._migFolioPagadoTaller = true;
      changed = true;
    }
    // Asistencia y recetario (portal de Lex, Fase 3).
    if (!data._migAsistenciaTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (typeof i.asistio !== 'boolean') i.asistio = false;
        if (typeof i.recetarioEnviado !== 'boolean') i.recetarioEnviado = false;
      });
      data._migAsistenciaTaller = true;
      changed = true;
    }
    // Reconocimiento enviado (portal de Lex, Fase 3 parte 2).
    if (!data._migReconocimientoTaller) {
      (data.inscripcionesTaller || []).forEach((i) => {
        if (typeof i.reconocimientoEnviado !== 'boolean') i.reconocimientoEnviado = false;
        if (i.reconocimientoFolio === undefined) i.reconocimientoFolio = null;
      });
      data._migReconocimientoTaller = true;
      changed = true;
    }
    // Pestaña de Sheets por defecto (titulo + " div" si es Division) para
    // las sesiones que ya existian con el campo vacio — las importadas a
    // mano o por la sincronizacion automatica antes de este cambio.
    if (!data._migHojaSheetsTallerAutoNombre) {
      const sedesPorId = new Map((data.sedes || []).map((s) => [s.id, s]));
      (data.sesionesTaller || []).forEach((s) => {
        if (s.hojaSheets) return;
        const sede = sedesPorId.get(s.sedeId);
        s.hojaSheets = `${s.titulo}${esSedeDivision(sede && sede.nombre) ? ' div' : ''}`;
      });
      data._migHojaSheetsTallerAutoNombre = true;
      changed = true;
    }
    // Direccion y link de mapa en cada sede (Fase 2: la pagina publica
    // /talleres/<slug> necesita mostrar "sede con mapa").
    if (!data._migDireccionSedes) {
      (data.sedes || []).forEach((s) => {
        if (s.direccion === undefined) s.direccion = '';
        if (s.mapaLink === undefined) s.mapaLink = '';
      });
      data._migDireccionSedes = true;
      changed = true;
    }
    // Rellena la direccion y el link de mapa reales de cada sede (quedaron
    // vacios desde que se agrego el campo arriba, nadie los habia puesto a
    // mano) — sacados del copy real que ya se manda por WhatsApp. Solo
    // escribe si esta vacio, para no pisar algo que el equipo ya haya
    // corregido en /admin.
    if (!data._migDireccionSedesReales) {
      const DIRECCIONES_SEDES = {
        nativitas: 'Antonio Rodríguez 34, Col. San Simón Ticumac, Ciudad de México (3 cuadras del Metro Portales o Nativitas)',
        'division del norte': 'Av. División del Norte 3651, Plaza Real de Coyoacán Local 7, Coyoacán, Ciudad de México (entre Nezahualpilli y Registro Federal, Tren Ligero)',
      };
      const normalizarNombreSede = (t) => String(t || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      (data.sedes || []).forEach((s) => {
        const direccion = DIRECCIONES_SEDES[normalizarNombreSede(s.nombre)];
        if (!direccion) return;
        if (!s.direccion) s.direccion = direccion;
        if (!s.mapaLink) s.mapaLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(direccion)}`;
      });
      data._migDireccionSedesReales = true;
      changed = true;
    }
    // Campaña noviembre · semana 1 (5-8 nov 2026): 8 talleres con copy de
    // Manuel (artes + info del 22 oct), dados de alta de una sola vez para
    // que cada uno tenga ya su pagina /talleres/<slug> con foto y se pueda
    // ligar desde Meta Ads (en vez de mandar a WhatsApp). Varios talleres
    // tienen dos fechas alternas ("jueves o sabado") — cada fecha es su
    // propia sesion/pagina, como ya funciona el resto del calendario.
    if (!data._migTalleresNov26Semana1) {
      const SEED_DIR_TALLERES = path.join(__dirname, '..', 'seed-archivos', 'talleres-nov26-s1');
      const sedePorNombre = (nombre) => (data.sedes || []).find(
        (s) => s.nombre.toLowerCase().includes(nombre.toLowerCase())
      );
      const sedeNativitas = sedePorNombre('nativitas');
      const sedeDivision = sedePorNombre('divisi');
      const copiarImagen = (archivo) => {
        const origen = path.join(SEED_DIR_TALLERES, archivo);
        if (!fs.existsSync(origen)) return '';
        const destino = `${crypto.randomUUID()}${path.extname(archivo)}`;
        fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
        return `/uploads/${destino}`;
      };
      const HORARIO_MANANA = '10:00 am – 2:00 pm';
      const HORARIO_TARDE = '4:00 pm – 8:00 pm';
      const TALLERES_NOV26_S1 = [
        {
          sede: sedeNativitas,
          titulo: 'Cheesecakes Horneados',
          fechas: ['2026-11-05', '2026-11-07'],
          horario: HORARIO_MANANA,
          imagen: 'cheesecake.jpg',
          descripcion: 'El cheesecake horneado, cremoso y sin una sola grieta. New York clásico, zarzamora con compota casera y estilo tortuga. Base firme, batido sin aire y horneado a baño maría. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas 3 cheesecakes: New York Clásico, Zarzamora con mermelada natural y Estilo Tortuga. Además aprendes la base de galleta firme, el batido sin aire, el horneado a baño maría sin grietas, y el enfriado, desmolde y conservación.',
        },
        {
          sede: sedeNativitas,
          titulo: 'Chocolatería Básica',
          fechas: ['2026-11-05', '2026-11-07'],
          horario: HORARIO_MANANA,
          imagen: 'chocolate.jpg',
          descripcion: 'El chocolate se trabaja con técnica, no con suerte. Trufas, rocas, enjambres y tortugas. Más el fundido sin errores y una ganache que no se corta. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas trufas, rocas, enjambres y tortugas. Además aprendes a distinguir cobertura real de sucedáneo, el fundido controlado sin quemar el chocolate, la ganache (emulsión estable y proporciones), qué hacer si se corta el chocolate, y conservación y empaque.',
        },
        {
          sede: sedeNativitas,
          titulo: 'Velas Comestibles',
          fechas: ['2026-11-06', '2026-11-08'],
          horario: HORARIO_MANANA,
          imagen: 'velas.jpg',
          descripcion: 'Parece una vela. Se enciende. Y se come. Tres velas comestibles: de mantequilla, de chocolate y de frutos rojos. Con mecha comestible y control de flama. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas 3 velas comestibles: base de mantequilla, base de chocolate y de frutos rojos. Además aprendes mecha comestible y control de flama, estabilización de la grasa, decoración de cada vela, y conservación y cadena de frío.',
        },
        {
          sede: sedeNativitas,
          titulo: 'Aguas Michoacanas',
          fechas: ['2026-11-06', '2026-11-08'],
          horario: HORARIO_MANANA,
          imagen: 'aguas.jpg',
          descripcion: 'El agua fresca que no se pone aguada ni se va al fondo. 14 aguas: 8 clásicas estilo Michoacana y 6 gourmet de autor. Más el punto de dulzor de la base, contando el hielo. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas 14 aguas: horchata, jamaica, limón con chía, tamarindo, fresa con leche, melón, piña colada y mango con chile (clásicas), más jamaica con lavanda, pepino con menta y limón, piña con albahaca y jengibre, guayaba con flor de jamaica, maracuyá con hierbabuena y coco tostado con vainilla (gourmet). Además aprendes el punto de dulzor contando el hielo, que la fruta no se vaya al fondo ni se oxide, y conservación de cada agua.',
        },
        {
          sede: sedeNativitas,
          titulo: 'Tablas de Charcutería',
          fechas: ['2026-11-07'],
          horario: HORARIO_TARDE,
          imagen: 'charcuteria.jpg',
          descripcion: 'La tabla que se roba la reunión. Rosas de charcutería, plisados en abanico, geometría en quesos y zonificación para que luzca llena. Taller vespertino de 4 horas, para principiantes.',
          queAprendes: 'Armas tu propia tabla de 15x25 cm con rosas de charcutería, plisados en abanico, geometría en quesos y zonificación estética. Además aprendes elección de quesos y carnes frías, corte de quesos según su textura, y conservación y empaque para llevar.',
        },
        {
          sede: sedeNativitas,
          titulo: 'Carnitas',
          fechas: ['2026-11-08'],
          horario: HORARIO_MANANA,
          imagen: 'carnitas.jpg',
          descripcion: 'Carnitas doradas por fuera y jugosas por dentro. La receta completa, más las salsas y los nopales que las acompañan. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas carnitas completas, las salsas que las acompañan y nopales. Además aprendes selección de cortes, manejo de grasa y temperatura, el punto dorado sin resecar la carne, y conservación.',
        },
        {
          sede: sedeDivision,
          titulo: 'Galletas NY',
          fechas: ['2026-11-05', '2026-11-07'],
          horario: HORARIO_MANANA,
          imagen: 'galletasny.jpg',
          descripcion: 'La galleta gruesa estilo Nueva York, con el centro suave. Cinco rellenas: conejito de chocolate, red velvet, volcán de chocolate y avellana, caramelo especiado y carrot cake. Masa que no se extiende, reposo en frío y el punto exacto de horneado. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas 5 galletas rellenas: conejito de chocolate, corazón red velvet, volcán de chocolate y avellana, caramelo especiado y carrot cake. Además aprendes la masa que no se extiende en el horno, reposo en frío y porcionado, el punto de horneado para un centro suave, y conservación y empaque.',
        },
        {
          sede: sedeDivision,
          titulo: 'Tiramisú Douyin',
          fechas: ['2026-11-06', '2026-11-08'],
          horario: HORARIO_MANANA,
          imagen: 'tiramisu.jpg',
          descripcion: 'El tiramisú que está arrasando en redes. Cuatro sabores: mango, frutos rojos, cookies and cream y pistacho. En molde, con capas visibles. Taller presencial de 4 horas, para principiantes.',
          queAprendes: 'Preparas tiramisú en 4 sabores: mango, frutos rojos, cookies and cream y pistacho. Además aprendes crema estable que no se escurre, capas visibles y parejas en molde, remojo justo de la base, y conservación en frío.',
        },
      ];
      TALLERES_NOV26_S1.forEach((t) => {
        if (!t.sede) return; // sede no encontrada: no crea nada a ciegas
        const fotoUrl = copiarImagen(t.imagen);
        t.fechas.forEach((fecha) => {
          const mismaFecha = data.sesionesTaller.filter((s) => s.sedeId === t.sede.id && s.fecha === fecha);
          data.sesionesTaller.push({
            id: nextId(data.sesionesTaller),
            sedeId: t.sede.id,
            fecha,
            titulo: t.titulo,
            estado: 'disponible',
            horario: t.horario,
            orden: mismaFecha.length,
            slug: slugUnicoSesionTaller(data, t.titulo),
            descripcion: t.descripcion,
            queAprendes: t.queAprendes,
            fotoUrl,
            precioTotal: 1049,
            anticipo: 400,
            cupoMaximo: 20,
            hojaSheets: `${t.titulo}${esSedeDivision(t.sede.nombre) ? ' div' : ''}`,
          });
        });
      });
      data._migTalleresNov26Semana1 = true;
      changed = true;
    }
    // Resuelve el duplicado: el calendario fisico ya habia sincronizado solo
    // estos mismos talleres (ej. "Cheesecake" sin foto/precio) ANTES de que
    // la migracion de arriba agregara su version completa ("Cheesecakes
    // Horneados" con foto, descripcion y precio) — misma sede/fecha/horario,
    // dos sesiones distintas. Aqui se fusionan: la sesion vieja (la que ya
    // existia, con su slug e inscritos si los tiene) se queda, se le rellena
    // SOLO lo que le faltaba (nunca pisa un dato que el equipo ya haya
    // puesto a mano), se le pasan los inscritos de la duplicada nueva (por si
    // alguien alcanzo a registrarse en los minutos que estuvo viva), y la
    // duplicada se borra. Si no hay exactamente una sesion vieja que
    // coincida (0 o mas de 1), no se toca nada — mejor dejar el duplicado
    // visible que fusionar a ciegas.
    if (!data._migTalleresNov26Semana1Fusion) {
      // Palabra clave que debe aparecer en el titulo de la sesion vieja para
      // considerarla "la misma" — no basta con sede+fecha, porque varios
      // talleres MIOS de este mismo lote comparten sede/fecha/horario (ej.
      // Cheesecakes y Chocolateria el mismo jueves por la manana en
      // Nativitas: son dos talleres distintos en paralelo, no un duplicado).
      const CLAVES_NOV26_S1 = [
        { slug: 'cheesecakes-horneados', clave: 'cheesecake' },
        { slug: 'cheesecakes-horneados-2', clave: 'cheesecake' },
        { slug: 'chocolateria-basica', clave: 'chocolat' },
        { slug: 'chocolateria-basica-2', clave: 'chocolat' },
        { slug: 'velas-comestibles', clave: 'vela' },
        { slug: 'velas-comestibles-2', clave: 'vela' },
        { slug: 'aguas-michoacanas', clave: 'agua' },
        { slug: 'aguas-michoacanas-2', clave: 'agua' },
        { slug: 'tablas-de-charcuteria', clave: 'charcuter' },
        { slug: 'carnitas', clave: 'carnita' },
        { slug: 'galletas-ny', clave: 'galleta' },
        { slug: 'galletas-ny-2', clave: 'galleta' },
        { slug: 'tiramisu-douyin', clave: 'tiramis' },
        { slug: 'tiramisu-douyin-2', clave: 'tiramis' },
      ];
      const SLUGS_NOV26_S1 = new Set(CLAVES_NOV26_S1.map((c) => c.slug));
      const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      CLAVES_NOV26_S1.forEach(({ slug, clave }) => {
        const mia = data.sesionesTaller.find((s) => s.slug === slug);
        if (!mia) return; // ya se fusiono y se borro en una vuelta anterior
        const candidatos = data.sesionesTaller.filter((s) => s.id !== mia.id
          && !SLUGS_NOV26_S1.has(s.slug) && s.sedeId === mia.sedeId && s.fecha === mia.fecha
          && normalizar(s.titulo).includes(clave));
        if (candidatos.length !== 1) return; // 0 o ambiguo (>1): no se toca
        const original = candidatos[0];
        if (!original.fotoUrl && mia.fotoUrl) original.fotoUrl = mia.fotoUrl;
        if (!original.descripcion && mia.descripcion) original.descripcion = mia.descripcion;
        if (!original.queAprendes && mia.queAprendes) original.queAprendes = mia.queAprendes;
        if (!original.precioTotal) original.precioTotal = mia.precioTotal;
        if (!original.anticipo) original.anticipo = mia.anticipo;
        if (original.cupoMaximo == null) original.cupoMaximo = mia.cupoMaximo;
        (data.inscripcionesTaller || []).forEach((i) => {
          if (i.sesionTallerId === mia.id) i.sesionTallerId = original.id;
        });
        data.sesionesTaller = data.sesionesTaller.filter((s) => s.id !== mia.id);
      });
      data._migTalleresNov26Semana1Fusion = true;
      changed = true;
    }
    // Cambio de fecha pedido por Manuel (23 nov 2026): Liliana Vilchis Soto
    // (inscripcion 198) pasa de Fresas Cubiertas 3 dic (sesion 444) al 5 dic
    // (sesion 446), misma sede Nativitas y mismo horario. Una sola vez.
    if (!data._migCambioFechaInscripcion198) {
      const ins = (data.inscripcionesTaller || []).find((i) => i.id === 198 && i.sesionTallerId === 444);
      const destino = data.sesionesTaller.find((s) => s.id === 446);
      if (ins && destino) {
        ins.sesionTallerId = 446;
        ins.fecha = destino.fecha;
        ins.horario = destino.horario;
        ins.recordatorio2diasEnviado = false;
        ins.recordatorioMismoDiaEnviado = false;
        ins.sheetsSincronizado = false;
      }
      data._migCambioFechaInscripcion198 = true;
      changed = true;
    }
    // Cambio de fecha pedido por Manuel (27 nov 2026): Blanca Estela Guevara
    // Cruz (inscripcion 254) pasa de Galleta Decorada Navideña 28 nov
    // (sesion 540) al 29 nov (sesion 534), misma sede Nativitas y mismo
    // horario. Una sola vez.
    // 22 dic 2026: Saludables y Macarons del mié 23 dic se cancelaron; las 2
    // inscritas pasan al sáb 26 (ya están así en el Excel). Una sola vez. No se
    // marca sheetsSincronizado=false para no duplicar su fila en el Excel.
    if (!data._migMover23a26dic) {
      for (const [insId, de, a] of [[405, 485, 487], [302, 484, 486]]) {
        const ins = (data.inscripcionesTaller || []).find((i) => i.id === insId && i.sesionTallerId === de);
        const destino = data.sesionesTaller.find((s) => s.id === a);
        if (ins && destino) {
          ins.sesionTallerId = a;
          ins.fecha = destino.fecha;
          ins.horario = destino.horario;
          ins.recordatorio1diaEnviado = false;
          ins.recordatorio2diasEnviado = false;
          ins.recordatorioMismoDiaEnviado = false;
        }
      }
      data._migMover23a26dic = true;
      changed = true;
    }
    // 27 dic 2026: fechas a las que les cambiaron el nombre y se quedaron con
    // el link viejo (Coctelería, Repostería Canábica). El link nuevo sale del
    // nombre; el viejo queda en slugsAnteriores y redirige (301).
    if (!data._migSlugsConNombre) {
      for (const id of [571, 629, 579, 635, 587, 595, 666, 670]) {
        const ses = (data.sesionesTaller || []).find((x) => x.id === id);
        if (!ses || !ses.titulo) continue;
        const viejo = ses.slug;
        const nuevo = slugUnicoSesionTaller(data, ses.titulo, ses.id);
        if (nuevo && nuevo !== viejo) { ses.slugsAnteriores = [...(ses.slugsAnteriores || []), viejo]; ses.slug = nuevo; }
      }
      data._migSlugsConNombre = true;
      changed = true;
    }
    if (!data._migCambioFechaInscripcion254) {
      const ins = (data.inscripcionesTaller || []).find((i) => i.id === 254 && i.sesionTallerId === 540);
      const destino = data.sesionesTaller.find((s) => s.id === 534);
      if (ins && destino) {
        ins.sesionTallerId = 534;
        ins.fecha = destino.fecha;
        ins.horario = destino.horario;
        ins.recordatorio2diasEnviado = false;
        ins.recordatorioMismoDiaEnviado = false;
        ins.sheetsSincronizado = false;
      }
      data._migCambioFechaInscripcion254 = true;
      changed = true;
    }
    // Migra el antiguo muro unico de comunidad (sin publicacion) a una
    // publicacion "General" para no perder los mensajes ya escritos.
    const mensajesSinPublicacion = (data.mensajesComunidad || []).filter((m) => !m.publicacionId);
    if (mensajesSinPublicacion.length) {
      const publicacionGeneral = {
        id: nextId(data.publicacionesComunidad),
        titulo: 'General',
        texto: 'Publicación general de la comunidad.',
        imagen: '',
        imagenNombre: null,
        createdAt: new Date().toISOString(),
      };
      data.publicacionesComunidad.push(publicacionGeneral);
      mensajesSinPublicacion.forEach((m) => { m.publicacionId = publicacionGeneral.id; });
      changed = true;
    }
    // Crea el producto "Recetario del mes" ($100), para que cualquiera lo
    // compre en /inicio sin necesidad de membresia. Su archivo se mantiene
    // sincronizado con el que se sube en /admin > Membresia (mismo PDF que
    // reciben los miembros gratis) cada vez que se actualiza ahi.
    if (!data.products.find((p) => p.slug === 'recetario-del-mes')) {
      const item = {
        id: nextId(data.products),
        orden: data.products.length,
        categoria: 'ebook',
        etiqueta: 'Regalo del mes',
        destacado: '',
        titulo: 'Recetario del mes',
        subtitulo: '',
        descripcionCorta: 'El recetario de regalo de este mes — gratis con tu membresía, o disponible aquí por separado.',
        descripcionLarga: '',
        bullets: [],
        precio: '100',
        precioAnterior: '',
        precioMembresia: '',
        boton: 'Quiero el recetario',
        imagen: '',
        galeria: [],
        archivo: data.contenidoMembresia.recetarioUrl || '',
        archivoNombre: data.contenidoMembresia.recetarioNombre || '',
        slug: 'recetario-del-mes',
        productosRelacionados: [],
        esPaquete: false,
        ocultoEnCatalogo: true,
      };
      data.products.push(item);
      changed = true;
    }
    if (sincronizarEtiquetasClaseGratis(data)) changed = true;
    if (changed) await persistirAhora();
  } else {
    data = datosPorDefecto();
    await pool.query('INSERT INTO app_data (id, data) VALUES (1, $1)', [JSON.stringify(data)]);
  }
  console.log('[store] Datos cargados desde PostgreSQL.');
}

function load() {
  if (!data) {
    throw new Error('[store] Los datos todavia no se han cargado (falta llamar a init antes de usar el store).');
  }
  return data;
}

// Los datos viven en memoria y se guardan completos (un solo JSON) en
// Postgres. Antes cada save() encolaba su propia escritura: con 15 mil
// contactos, varias escrituras seguidas serializaban todo una y otra vez y
// trababan el servidor (el panel se sentia lento). Ahora los save() que
// llegan mientras hay una escritura en curso se juntan en UNA sola
// escritura siguiente, que ya lleva todos los cambios.
let escrituraPendiente = false;
function save() {
  if (escrituraPendiente) return;
  escrituraPendiente = true;
  colaEscritura = colaEscritura
    .then(() => new Promise((r) => setTimeout(r, 200)))
    .then(() => {
      escrituraPendiente = false;
      return persistirAhora();
    })
    .catch((e) => {
      escrituraPendiente = false;
      console.error('[store] No se pudo guardar en la base de datos:', e.message);
    });
}

function flush() {
  return colaEscritura;
}

function nextId(list) {
  return list.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

function slugify(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function slugUnico(base, productos, excludeId) {
  let slug = slugify(base) || 'producto';
  let intento = slug;
  let n = 2;
  while (productos.some((p) => p.slug === intento && p.id !== excludeId)) {
    intento = `${slug}-${n}`;
    n += 1;
  }
  return intento;
}

// Misma logica que el temporizador del sitio (public/*.html): calcula la
// fecha (YYYY-MM-DD) de la proxima ocurrencia de la clase en vivo segun el
// dia de la semana y hora configurados. Se usa para saber a que sesion
// especifica corresponde un cobro — cada semana es una fecha distinta.
// fechaEspecifica (YYYY-MM-DD) es para transmisiones de fecha suelta, que
// no caen en un dia fijo de la semana: si viene, manda sobre el calculo
// semanal de abajo.
function proximaFechaClaseISO(diaSemana, hora, fechaEspecifica) {
  if (fechaEspecifica) return fechaEspecifica;
  const ahora = new Date();
  const d = new Date(ahora);
  const [hh, mm] = String(hora || '19:00').split(':').map((n) => parseInt(n, 10) || 0);
  d.setHours(hh, mm, 0, 0);
  const dia = Math.min(6, Math.max(0, parseInt(diaSemana, 10) || 0));
  const diasAlObjetivo = (dia - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diasAlObjetivo);
  if (d <= ahora) d.setDate(d.getDate() + 7);
  return d.toISOString().slice(0, 10);
}

// Suma (o actualiza) un contacto a la lista de campañas de correo masivo.
// La usan tanto la importacion manual por CSV como cada formulario del sitio
// que capture un correo con consentimiento para promociones, para que esos
// registros sirvan para algo mas que quedarse guardados sin usarse. Regresa
// true si se agrego, false si ya existia (y se actualizo), o null si el
// correo no era valido.
// Etiqueta de campaña de cada clase gratis según su fecha, para poder
// filtrar en /admin > Campañas a quién se registró a cuál (antes todas
// quedaban como "pan-de-muerto").
const SLUGS_CLASE_GRATIS = { '2026-10-26': 'pan-de-muerto', '2026-11-09': 'galletas-ny' };
function slugClaseGratis(fecha) {
  const m = data && Array.isArray(data.masterclasses) ? data.masterclasses.find((x) => x.fecha === fecha) : null;
  if (m && m.slug) return m.slug;
  return SLUGS_CLASE_GRATIS[fecha] || (fecha ? String(fecha) : 'sin-fecha');
}

// ---- Masterclasses (alta en /admin > Masterclasses) ----
const MASTERCLASSES_SEMILLA = [
  { slug: 'pan-de-muerto', titulo: 'Clase gratis: Pan de Muerto', fecha: '2026-10-26', horarios: [], descripcion: '', whatsappGrupo: '', recetarioArchivo: '', recetarioNombre: '', accesoCierre: '' },
  { slug: 'galletas-ny', titulo: 'Masterclass gratis: Galletas NY', fecha: '2026-11-09', horarios: ['9:00', '12:00', '15:00', '18:00'], descripcion: '', whatsappGrupo: 'https://chat.whatsapp.com/Fk4F3fomJpj1nl0h8IWNHq', recetarioArchivo: 'Endulcora_Recetario_MasterClass_Galletas_NY.pdf', recetarioNombre: 'Recetario Galletas NY Endulcora.pdf', accesoCierre: '' },
  {
    slug: 'casa-de-jengibre',
    titulo: 'Masterclass gratis: Casa de Jengibre',
    fecha: '2026-12-07',
    horarios: ['10:00', '14:00', '18:00'],
    descripcion: 'Clase demo gratis: el chef arma frente a ti una casa de jengibre paso a paso, con piezas ya horneadas y glasé real para pegar paredes y techo. Tú solo ves y aprendes; no necesitas traer nada.',
    whatsappGrupo: 'https://chat.whatsapp.com/EJcOvY37NeTBYmz779PvSa',
    recetarioArchivo: 'Endulcora_Recetario_MasterClass_Casa_de_Jengibre.pdf',
    recetarioNombre: 'Recetario Casa de Jengibre Endulcora.pdf',
    accesoCierre: '2026-12-06T23:59',
  },
];

function slugDeTitulo(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^(masterclass|clase)( gratis)?:?\s*/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'masterclass';
}

function diaAntes(fecha) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Valores de /admin > Contenido que deja una masterclass al activarse. Lo
// propio de la anterior (links, grabación, recetario, oferta) se limpia.
function contenidoDeMasterclass(m, actual = {}) {
  return {
    clasegratis_activo: 'true',
    clasegratis_titulo: m.titulo,
    clasegratis_descripcion: m.descripcion || '',
    clasegratis_fecha: m.fecha,
    clasegratis_horarios: (m.horarios || []).join(', '),
    clasegratis_whatsapp_grupo: m.whatsappGrupo || actual.clasegratis_whatsapp_grupo || '',
    clasegratis_confirmacion_limite: diaAntes(m.fecha),
    clasegratis_acceso_cierre: m.accesoCierre || `${diaAntes(m.fecha)}T23:59`,
    clasegratis_link_clase: '',
    clasegratis_link_grabacion: '',
    clasegratis_arte: m.arte || '',
    clasegratis_recetario_url: '',
    clasegratis_recetario_nombre: '',
    clasegratis_recetario_incluido_puesto: '',
    clasegratis_taller_oferta: '',
    clasegratis_taller_fechas_nativitas: '',
    clasegratis_taller_fechas_division: '',
  };
}

// Convierte "10 am, 2 pm, 6:00 pm" o "10:00, 14:00" a horas de inicio de 24 h.
function normalizarHorarios(valor) {
  const lista = Array.isArray(valor) ? valor : String(valor || '').split(/[,;\n]+/);
  return lista.map((h) => {
    const t = String(h).trim().toLowerCase().replace(/\./g, '');
    const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    if (!m) return '';
    let hora = Number(m[1]);
    if (m[3] === 'pm' && hora < 12) hora += 12;
    if (m[3] === 'am' && hora === 12) hora = 0;
    if (hora > 23) return '';
    return `${hora}:${m[2] || '00'}`;
  }).filter(Boolean);
}

// Recalcula las etiquetas "clase-gratis:<clase>" y "<clase>:acceso-pagado" /
// "<clase>:sin-acceso" de los contactos a partir de los registros. Es
// idempotente; se corre al abrir la lista de contactos.
let huellaEtiquetasClaseGratis = '';
function sincronizarEtiquetasClaseGratis(data) {
  const porCorreo = new Map();
  (data.registrosClaseGratis || []).forEach((r) => {
    const correo = String(r.correo || '').trim().toLowerCase();
    if (!correo) return;
    const slug = slugClaseGratis(r.fecha);
    const set = porCorreo.get(correo) || new Set();
    set.add(`clase-gratis:${slug}`);
    set.add(r.accesoEstado === 'pagado' ? `${slug}:acceso-pagado` : `${slug}:sin-acceso`);
    porCorreo.set(correo, set);
  });
  const slugs = new Set([...Object.values(SLUGS_CLASE_GRATIS)]);
  (data.registrosClaseGratis || []).forEach((r) => slugs.add(slugClaseGratis(r.fecha)));
  const esDeClase = (e) => e.startsWith('clase-gratis:')
    || [...slugs].some((sl) => e === `${sl}:acceso-pagado` || e === `${sl}:sin-acceso`);
  let cambio = false;
  (data.contactosCampana || []).forEach((c) => {
    const correctas = porCorreo.get(c.email);
    if (!correctas) return;
    const actuales = Array.isArray(c.etiquetas) ? c.etiquetas : [];
    const otras = actuales.filter((e) => !esDeClase(e));
    const nuevas = [...otras, ...correctas];
    if (nuevas.length !== actuales.length || nuevas.some((e) => !actuales.includes(e))) {
      c.etiquetas = nuevas;
      cambio = true;
    }
  });
  return cambio;
}

const ALCALDIAS_CDMX = ['Álvaro Obregón', 'Azcapotzalco', 'Benito Juárez', 'Coyoacán', 'Cuajimalpa', 'Cuauhtémoc', 'Gustavo A. Madero', 'Iztacalco', 'Iztapalapa', 'Magdalena Contreras', 'Miguel Hidalgo', 'Milpa Alta', 'Tláhuac', 'Tlalpan', 'Venustiano Carranza', 'Xochimilco'];

function upsertContactoCampana(data, { email, nombre, telefono, etiquetas }) {
  const correo = String(email || '').trim().toLowerCase();
  if (!correo || !correo.includes('@')) return null;
  const nuevasEtiquetas = Array.isArray(etiquetas) ? etiquetas.filter(Boolean) : [];
  const existente = data.contactosCampana.find((c) => c.email === correo);
  if (existente) {
    if (nombre) existente.nombre = String(nombre).trim();
    if (telefono) existente.telefono = String(telefono).trim();
    if (!Array.isArray(existente.etiquetas)) existente.etiquetas = [];
    nuevasEtiquetas.forEach((e) => { if (!existente.etiquetas.includes(e)) existente.etiquetas.push(e); });
    return false;
  }
  data.contactosCampana.push({
    id: nextId(data.contactosCampana),
    email: correo,
    nombre: String(nombre || '').trim(),
    telefono: String(telefono || '').trim(),
    etiquetas: nuevasEtiquetas,
    activo: true,
    unsubToken: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  });
  return true;
}

// Reemplaza la etiqueta de segmento de un contacto (quita cualquier
// "segmento:*" anterior y pone la nueva), para que al reclasificar a
// alguien no se acumulen etiquetas viejas contradictorias.
function reemplazarEtiquetaSegmento(data, email, nuevaEtiqueta) {
  const correo = String(email || '').trim().toLowerCase();
  const contacto = data.contactosCampana.find((c) => c.email === correo);
  if (!contacto) return;
  if (!Array.isArray(contacto.etiquetas)) contacto.etiquetas = [];
  contacto.etiquetas = contacto.etiquetas.filter((e) => !e.startsWith('segmento:'));
  if (nuevaEtiqueta) contacto.etiquetas.push(nuevaEtiqueta);
}

// Temas de interes que puede marcar quien se registra a la clase gratis en
// sala (opcional, sirve para decidir el tema de las siguientes clases).
const TEMAS_CLASE_GRATIS = ['panaderia', 'chocolate', 'reposteria', 'velas', 'cocina_salada'];

// Semilla de los 4 apartados originales del catalogo de eBooks (ver
// migracion _migApartadosEbooksCatalogo mas abajo). De aqui en adelante
// viven en data.apartadosEbooks (administrables desde /admin: se pueden
// crear nuevos, editar nombre/descripcion, o borrar) -- esto es solo lo
// que se usa UNA VEZ para crear los primeros 4 con los mismos slugs que
// ya traian los eBooks existentes en su campo "apartado".
const APARTADOS_EBOOKS_SEED = [
  { slug: 'panaderia', nombre: 'Panadería y Repostería', desc: 'Pan, galletas, pasteles y masa madre.' },
  { slug: 'mexicana', nombre: 'Comida Mexicana', desc: 'Tamales, antojitos y platillos tradicionales.' },
  { slug: 'internacional', nombre: 'Comida Internacional', desc: 'Sushi, pizza, cocina española y más.' },
  { slug: 'especiales', nombre: 'Snacks, Mesas y Especiales', desc: 'Botanas, mesas de montaje y recetas para necesidades especiales.' },
];

// Los 32 estados de la Republica Mexicana, para formularios de registro que
// piden de donde es quien se inscribe (sirve para campañas dirigidas por
// zona). Se guarda tal cual (con acentos) porque es lo que se ve en listas
// y exports; la etiqueta de campañas usa una version sin acentos/minusculas
// (ver etiquetaEstado abajo).
const ESTADOS_MEXICO = [
  'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua',
  'Ciudad de México', 'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero',
  'Hidalgo', 'Jalisco', 'Michoacán', 'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla',
  'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa', 'Sonora', 'Tabasco', 'Tamaulipas',
  'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
];

// Los talleres presenciales solo corren en estos dos bloques fijos — ni el
// formulario de admin ni ninguna importacion aceptan otro horario.
const HORARIOS_VALIDOS_TALLER = ['10:00 am – 2:00 pm', '4:00 pm – 8:00 pm', '8:00 pm – 11:00 pm'];

// Para pasar cualquier texto (estado o pais) a una etiqueta de campañas
// filtrable: minusculas y sin acentos (ej. "Querétaro" -> "queretaro").
function slugZona(texto) {
  return String(texto || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Las pestañas de "Inscritos 2026" de la sede División del Norte siempre
// terminan en " div" (ver docs/google-sheets.md) — mismo criterio que usa
// automatizacionesTaller.js para adivinar la pestaña si no se fijo una.
function esSedeDivision(nombreSede) {
  return /divisi[oó]n/i.test(String(nombreSede || ''));
}

// Slug url-friendly para la pagina publica de cada taller (/talleres/<slug>):
// minusculas, sin acentos, espacios y caracteres raros convertidos a guion.
function slugificar(texto) {
  return String(texto || '').trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Genera un slug unico dentro de sesionesTaller (le agrega un numero si ya
// existe), ignorando el propio id cuando se esta editando una sesion que ya
// tenia ese slug.
function slugUnicoSesionTaller(data, base, idAIgnorar) {
  const limpio = slugificar(base) || 'taller';
  const usados = new Set(
    data.sesionesTaller.filter((s) => s.id !== idAIgnorar).map((s) => s.slug).filter(Boolean)
  );
  let slug = limpio;
  let n = 2;
  while (usados.has(slug)) {
    slug = `${limpio}-${n}`;
    n += 1;
  }
  return slug;
}

// Cupo restante de un taller = cupo maximo configurado, menos las
// inscripciones YA PAGADAS (a peticion del dueño del sitio: un pago nada
// mas iniciado — "pendiente", ej. alguien que elige OXXO/SPEI y tarda en
// pagar, o que abandona el checkout a medio camino — ya NO aparta lugar;
// el cupo solo se ocupa cuando el pago se hace efectivo). Si no se
// configuro cupoMaximo (null, talleres de antes de este campo), regresa
// null = "sin limite todavia", para no bloquear nada hasta que el admin lo
// configure.
// Temario por título: si una fecha no trae temario, se toma de config/temarios-talleres.json
let _temarios = null;
function normTitulo(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }
function conTemario(s) {
  if (!s || (String(s.queAprendes || '').trim() && String(s.descripcion || '').trim())) return s;
  if (_temarios === null) {
    try { _temarios = require('../config/temarios-talleres.json'); } catch (e) { _temarios = {}; }
  }
  const t = _temarios[normTitulo(s.titulo)];
  if (!t) return s;
  return { ...s, queAprendes: String(s.queAprendes || '').trim() ? s.queAprendes : t.queAprendes, descripcion: String(s.descripcion || '').trim() ? s.descripcion : (t.descripcion || s.descripcion) };
}

function cupoRestanteTaller(data, sesionTallerId) {
  const sesion = data.sesionesTaller.find((s) => s.id === Number(sesionTallerId));
  if (!sesion || sesion.cupoMaximo === null || sesion.cupoMaximo === undefined) return null;
  const ocupados = data.inscripcionesTaller.filter(
    (i) => i.sesionTallerId === Number(sesionTallerId) && i.estadoPago === 'pagado'
  ).length;
  return Math.max(0, sesion.cupoMaximo - ocupados);
}

// Precio total que le toca a una inscripcion: el de miembro si se aparto
// con el descuento del Club, si no el del taller.
function precioTotalDeInscripcion(i, sesion) {
  if (i && Number(i.precioMiembro) > 0) return Number(i.precioMiembro);
  if (i && Number(i.precioPactado) > 0) return Number(i.precioPactado);
  return sesion ? Number(sesion.precioTotal) || 0 : 0;
}

// Inscripciones con descuento de miembro que cuentan contra el limite del
// mes: pagadas, o pendientes cuyo apartado aun no vence.
function inscripcionCuentaDescuento(i) {
  if (!i || !(Number(i.precioMiembro) > 0)) return false;
  if (i.estadoPago === 'pagado') return true;
  if (i.estadoPago === 'pendiente' && i.vencePendienteEn && new Date(i.vencePendienteEn) > new Date()) return true;
  return false;
}

// Etiqueta de campañas a partir del pais/estado de un registro, para poder
// filtrar contactos por zona en la pestaña de Campañas (ej. "estado:jalisco"
// o "pais:estados-unidos"). Si esDeMexico es undefined (registros de antes
// de este campo), no se sabe la zona: no se manda ninguna etiqueta.
function etiquetasZona({ esDeMexico, estado, pais }) {
  if (esDeMexico === undefined) return [];
  if (!esDeMexico) {
    const slug = slugZona(pais);
    return [`pais:${slug || 'otro'}`];
  }
  const slug = slugZona(estado);
  return ['pais:mexico', ...(slug ? [`estado:${slug}`] : [])];
}

// Segmento que le toca a cada registrado de la clase gratis segun lo que se
// marca al cierre del dia (asistencia + compra real), cruzando registro con
// lo que de verdad paso. "Se hizo miembro" manda sobre todo lo demas porque
// esa persona sale de las promociones y entra a la comunicacion del club.
function segmentoClaseGratis({ asistio, compro, seHizoMiembro }) {
  if (seHizoMiembro) return 'se_hizo_miembro';
  if (asistio === true && compro) return 'asistio_compro';
  if (asistio === true) return 'asistio_no_compro';
  if (asistio === false) return 'no_asistio';
  return '';
}

// Identifica la sesion de chat/presencia de la clase en vivo: mientras haya
// un video de YouTube publicado, el chat se liga a ese video (no solo a la
// fecha), asi cada transmision nueva arranca con su propio chat en cuanto el
// admin pega el link nuevo, sin depender de que tambien actualice la fecha a
// mano. Sin video activo (antes de que empiece o ya archivada) usa la fecha.
function claveSesionClaseEnVivo(youtubeId, fecha) {
  return youtubeId ? `yt:${youtubeId}` : fecha;
}

// Clics de la página /links (reemplaza al Linktree de las bios). 19 dic 2026.
const REACCIONES_BLOG = ['encanta', 'hare', 'vender', 'mas'];

// Conteo por día (hora de CDMX) dentro de la entrada: campo[fecha][clave].
// Guarda 120 días para que la base no crezca sin fin.
function sumarDiaBlog(post, campo, clave, n = 1) {
  const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
  const porDia = post[campo] = post[campo] || {};
  const dia = porDia[fecha] = porDia[fecha] || {};
  const k = String(clave).toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40) || 'otro';
  dia[k] = Math.max(0, (dia[k] || 0) + n);
  const fechas = Object.keys(porDia).sort();
  while (fechas.length > 120) delete porDia[fechas.shift()];
}

function registrarClicLink(clave) {
  const d = load();
  if (!d.clicsLinks) d.clicsLinks = {};
  const dia = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
  const c = d.clicsLinks[clave] || (d.clicsLinks[clave] = { total: 0, dias: {} });
  c.total += 1;
  c.dias[dia] = (c.dias[dia] || 0) + 1;
  save();
}
function getClicsLinks() { return load().clicsLinks || {}; }

module.exports = {
  registrarClicLink,
  getClicsLinks,
  init,
  flush,
  UPLOAD_DIR,
  proximaFechaClaseEnVivo: proximaFechaClaseISO,
  claveSesionClaseEnVivo,

  getAnnouncements(onlyPublished = false) {
    const data = load();
    const items = [...data.announcements].sort((a, b) => b.id - a.id);
    return onlyPublished ? items.filter((a) => a.published) : items;
  },
  addAnnouncement({ title, body, published }) {
    const data = load();
    const item = {
      id: nextId(data.announcements),
      title,
      body,
      published: published !== false,
      createdAt: new Date().toISOString(),
    };
    data.announcements.push(item);
    save(data);
    return item;
  },
  updateAnnouncement(id, patch) {
    const data = load();
    const item = data.announcements.find((a) => a.id === Number(id));
    if (!item) return null;
    if (typeof patch.title === 'string') item.title = patch.title;
    if (typeof patch.body === 'string') item.body = patch.body;
    if (typeof patch.published === 'boolean') item.published = patch.published;
    save(data);
    return item;
  },
  deleteAnnouncement(id) {
    const data = load();
    data.announcements = data.announcements.filter((a) => a.id !== Number(id));
    save(data);
  },

  getMedia() {
    const data = load();
    return [...data.media].sort((a, b) => b.id - a.id);
  },
  addMedia({ kind, source, url, title, filename }) {
    const data = load();
    const item = {
      id: nextId(data.media),
      kind,
      source,
      url,
      title: title || '',
      filename: filename || null,
      userId: null,
      nombreAutor: '',
      estado: 'aprobado',
      createdAt: new Date().toISOString(),
    };
    data.media.push(item);
    save(data);
    return item;
  },
  // Foto que sube un cliente para la galeria publica: se publica de
  // inmediato (aparece en /galeria sin esperar aprobacion). El admin
  // conserva el control desde /admin para borrarla despues si hace falta.
  addMediaCliente({ userId, nombreAutor, url, title, filename }) {
    const data = load();
    const item = {
      id: nextId(data.media),
      kind: 'photo',
      source: 'upload',
      url,
      title: title || '',
      filename: filename || null,
      userId: userId || null,
      nombreAutor: String(nombreAutor || '').trim(),
      estado: 'aprobado',
      createdAt: new Date().toISOString(),
    };
    data.media.push(item);
    save(data);
    return item;
  },
  updateMedia(id, patch) {
    const data = load();
    const item = data.media.find((m) => m.id === Number(id));
    if (!item) return null;
    if (typeof patch.estado === 'string') item.estado = patch.estado;
    if (typeof patch.title === 'string') item.title = patch.title;
    save(data);
    return item;
  },
  deleteMedia(id) {
    const data = load();
    const item = data.media.find((m) => m.id === Number(id));
    data.media = data.media.filter((m) => m.id !== Number(id));
    data.comentariosGaleria = (data.comentariosGaleria || []).filter((c) => c.mediaId !== Number(id));
    save(data);
    return item;
  },

  getComentariosGaleria(mediaId) {
    const data = load();
    return (data.comentariosGaleria || [])
      .filter((c) => c.mediaId === Number(mediaId))
      .sort((a, b) => a.id - b.id);
  },
  addComentarioGaleria({ mediaId, userId, nombre, texto, fotoAutor }) {
    const data = load();
    data.comentariosGaleria = data.comentariosGaleria || [];
    const item = {
      id: nextId(data.comentariosGaleria),
      mediaId: Number(mediaId),
      userId: userId || null,
      nombre: String(nombre || '').trim(),
      texto: String(texto || '').trim(),
      fotoAutor: fotoAutor || '',
      createdAt: new Date().toISOString(),
    };
    data.comentariosGaleria.push(item);
    save(data);
    return item;
  },
  deleteComentarioGaleria(id) {
    const data = load();
    const item = (data.comentariosGaleria || []).find((c) => c.id === Number(id));
    data.comentariosGaleria = (data.comentariosGaleria || []).filter((c) => c.id !== Number(id));
    save(data);
    return item || null;
  },

  // ---- Secretos que el propio servidor consigue y guarda ----
  // (por ejemplo el permiso permanente de Google Ads, que se obtiene con un
  // clic del duenio de la cuenta y no se puede escribir a mano en Railway).
  getSecreto(clave) {
    const data = load();
    return (data.secretos && data.secretos[clave]) || null;
  },
  setSecreto(clave, valor) {
    const data = load();
    if (!data.secretos) data.secretos = {};
    if (valor === null || valor === undefined) delete data.secretos[clave];
    else data.secretos[clave] = valor;
    save(data);
    return valor;
  },

  // ---- Membresia mensual ($100 MXN, recetario + video de taller + lectura de eBooks) ----
  getContenidoMembresia() {
    return load().contenidoMembresia;
  },
  updateContenidoMembresia(patch) {
    const data = load();
    Object.assign(data.contenidoMembresia, patch);
    save(data);
    return data.contenidoMembresia;
  },

  // ---- Cobros de la membresia (para el registro contable en /admin > Ventas) ----
  getMembresiaPagos() {
    return [...load().membresiaPagos].sort((a, b) => b.id - a.id);
  },
  getMembresiaPagoPorAuthorizedId(mpAuthorizedPaymentId) {
    return load().membresiaPagos.find((p) => p.mpAuthorizedPaymentId === String(mpAuthorizedPaymentId)) || null;
  },
  updateMembresiaPago(id, patch) {
    const data = load();
    const item = data.membresiaPagos.find((p) => p.id === id);
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  addMembresiaPago({ userId, email, nombre, monto, estado, mpAuthorizedPaymentId, mpPaymentId, fecha }) {
    const data = load();
    const item = {
      id: nextId(data.membresiaPagos),
      userId: userId || null,
      email: email || '',
      nombre: nombre || '',
      monto,
      estado,
      mpAuthorizedPaymentId: String(mpAuthorizedPaymentId),
      mpPaymentId: mpPaymentId ? String(mpPaymentId) : '',
      createdAt: fecha || new Date().toISOString(),
    };
    data.membresiaPagos.push(item);
    save(data);
    return item;
  },

  // ---- Masterclasses: alta, historial y conteo por horario ----
  listMasterclasses() {
    const d = load();
    const activa = d.content.clasegratis_activo === 'true' ? d.content.clasegratis_fecha : null;
    return [...(d.masterclasses || [])]
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1))
      .map((m) => ({ ...m, activa: m.fecha === activa, resumen: this.resumenMasterclass(m.fecha) }));
  },
  getMasterclassPorFecha(fecha) {
    return (load().masterclasses || []).find((m) => m.fecha === fecha) || null;
  },
  // Alta (o edición si ya hay una con esa fecha). Regresa { error } o la masterclass.
  guardarMasterclass(campos) {
    const d = load();
    if (!Array.isArray(d.masterclasses)) d.masterclasses = [];
    const titulo = String(campos.titulo || '').trim();
    const fecha = String(campos.fecha || '').trim();
    const horarios = normalizarHorarios(campos.horarios);
    if (!titulo) return { error: 'Falta el nombre de la masterclass.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { error: 'La fecha va como AAAA-MM-DD.' };
    if (!horarios.length) return { error: 'Faltan los horarios (por ejemplo: 10 am, 2 pm, 6 pm).' };
    const tituloCompleto = /^(masterclass|clase)/i.test(titulo) ? titulo : `Masterclass gratis: ${titulo}`;
    let m = d.masterclasses.find((x) => x.fecha === fecha);
    const datos = {
      titulo: tituloCompleto,
      fecha,
      horarios,
      descripcion: String(campos.descripcion || '').trim(),
      whatsappGrupo: String(campos.whatsappGrupo || '').trim(),
      accesoCierre: String(campos.accesoCierre || '').trim(),
    };
    if (m) Object.assign(m, datos);
    else {
      let slug = slugDeTitulo(titulo);
      if (d.masterclasses.some((x) => x.slug === slug)) slug = `${slug}-${fecha}`;
      m = { id: nextId(d.masterclasses), slug, recetarioArchivo: '', recetarioNombre: '', ...datos, creadaEn: new Date().toISOString() };
      d.masterclasses.push(m);
    }
    // Si es la activa, los cambios pasan directo a la página de registro.
    if (d.content.clasegratis_activo === 'true' && d.content.clasegratis_fecha === fecha) {
      const c = contenidoDeMasterclass(m, d.content);
      ['clasegratis_titulo', 'clasegratis_descripcion', 'clasegratis_horarios', 'clasegratis_whatsapp_grupo', 'clasegratis_acceso_cierre']
        .forEach((k) => { d.content[k] = c[k]; });
    }
    save(d);
    return m;
  },
  // Pone esta masterclass en /clase-gratis (registro, acceso anticipado y correos).
  activarMasterclass(id) {
    const d = load();
    const m = (d.masterclasses || []).find((x) => x.id === Number(id));
    if (!m) return null;
    if (d.content.clasegratis_fecha === m.fecha && d.content.clasegratis_activo === 'true') return m;
    Object.assign(d.content, contenidoDeMasterclass(m, d.content));
    save(d);
    return m;
  },
  // Por horario: registrados, accesos pagados (presencial / en línea),
  // apartados en pago, Sí y No del correo «¿Asistirás?».
  resumenMasterclass(fecha) {
    const d = load();
    const m = (d.masterclasses || []).find((x) => x.fecha === fecha);
    const regs = (d.registrosClaseGratis || []).filter((r) => r.fecha === fecha);
    const horarios = [...new Set([...(m ? m.horarios : []), ...regs.map((r) => r.horario)])];
    const fila = (lista) => ({
      registrados: lista.length,
      pagados: lista.filter((r) => r.accesoEstado === 'pagado').length,
      pagadosPresencial: lista.filter((r) => r.accesoEstado === 'pagado' && r.accesoTipo !== 'online').length,
      pagadosOnline: lista.filter((r) => r.accesoEstado === 'pagado' && r.accesoTipo === 'online').length,
      apartados: lista.filter((r) => r.accesoEstado === 'apartado').length,
      si: lista.filter((r) => r.asistencia === 'si').length,
      no: lista.filter((r) => r.asistencia === 'no').length,
      asistieron: lista.filter((r) => r.asistio === true).length,
    });
    return {
      porHorario: horarios.map((h) => ({ horario: h, ...fila(regs.filter((r) => r.horario === h)) })),
      total: fila(regs),
    };
  },

  // ---- Contenido general del sitio (clave/valor) ----
  getContent() {
    return load().content;
  },
  updateContent(patch) {
    const data = load();
    Object.keys(patch).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(data.content, key) && typeof patch[key] === 'string') {
        data.content[key] = patch[key];
      }
    });
    save(data);
    return data.content;
  },

  // ---- Productos de la tienda ----
  getProducts() {
    const data = load();
    return [...data.products].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  },
  getProduct(id) {
    return load().products.find((p) => p.id === Number(id)) || null;
  },
  getProductBySlug(slug) {
    return load().products.find((p) => p.slug === slug) || null;
  },
  addProduct(fields) {
    const data = load();
    const item = {
      id: nextId(data.products),
      orden: data.products.length,
      categoria: 'ebook',
      etiqueta: '',
      destacado: '',
      titulo: '',
      subtitulo: '',
      descripcionCorta: '',
      descripcionLarga: '',
      bullets: [],
      precio: '',
      precioAnterior: '',
      precioMembresia: '',
      boton: 'Comprar',
      imagen: '',
      galeria: [],
      archivo: '',
      archivoNombre: '',
      slug: '',
      productosRelacionados: [],
      esPaquete: false,
      ocultoEnCatalogo: false,
      apartado: '',
      ...fields,
    };
    item.slug = slugUnico(item.slug || item.titulo, data.products, item.id);
    data.products.push(item);
    save(data);
    return item;
  },
  updateProduct(id, patch) {
    const data = load();
    const item = data.products.find((p) => p.id === Number(id));
    if (!item) return null;
    if (typeof patch.slug === 'string' && patch.slug.trim()) {
      patch = { ...patch, slug: slugUnico(patch.slug, data.products, item.id) };
    } else if (Object.prototype.hasOwnProperty.call(patch, 'slug')) {
      // vacío: no se toca el slug existente para no romper ligas ya publicadas
      patch = { ...patch };
      delete patch.slug;
    }
    Object.assign(item, patch);
    save(data);
    return item;
  },
  deleteProduct(id) {
    const data = load();
    const item = data.products.find((p) => p.id === Number(id));
    data.products = data.products.filter((p) => p.id !== Number(id));
    save(data);
    return item;
  },

  // ---- Apartados del catalogo de eBooks (/ebooks-<slug>, ver /admin >
  // Productos): administrables de verdad, no una lista fija en el codigo --
  // se pueden crear nuevos, renombrar, o borrar (sin perder los eBooks: los
  // que tenian ese apartado se quedan sin apartado, no se borran). ----
  getApartadosEbooks() {
    return [...load().apartadosEbooks].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  },
  getApartadoEbookPorSlug(slug) {
    return load().apartadosEbooks.find((a) => a.slug === slug) || null;
  },
  addApartadoEbook({ nombre, desc }) {
    const data = load();
    const nombreLimpio = String(nombre || '').trim();
    if (!nombreLimpio) return null;
    let slug = slugify(nombreLimpio) || 'apartado';
    let intento = slug;
    let n = 2;
    while (data.apartadosEbooks.some((a) => a.slug === intento)) {
      intento = `${slug}-${n}`;
      n += 1;
    }
    const item = {
      id: nextId(data.apartadosEbooks),
      orden: data.apartadosEbooks.length,
      slug: intento,
      nombre: nombreLimpio,
      desc: String(desc || '').trim(),
    };
    data.apartadosEbooks.push(item);
    save(data);
    return item;
  },
  // El slug no se puede editar una vez creado (es parte de la URL publica
  // /ebooks-<slug> -- cambiarlo rompería links ya compartidos/anunciados).
  updateApartadoEbook(id, patch) {
    const data = load();
    const item = data.apartadosEbooks.find((a) => a.id === Number(id));
    if (!item) return null;
    if (typeof patch.nombre === 'string' && patch.nombre.trim()) item.nombre = patch.nombre.trim();
    if (typeof patch.desc === 'string') item.desc = patch.desc.trim();
    save(data);
    return item;
  },
  deleteApartadoEbook(id) {
    const data = load();
    const item = data.apartadosEbooks.find((a) => a.id === Number(id));
    if (!item) return null;
    data.apartadosEbooks = data.apartadosEbooks.filter((a) => a.id !== Number(id));
    // Los eBooks que tenian este apartado no se borran, solo se quedan sin
    // apartado (vuelven a aparecer en /admin para asignarles uno nuevo).
    data.products.forEach((p) => { if (p.apartado === item.slug) p.apartado = ''; });
    save(data);
    return item;
  },

  // ---- Blog de recetas gratuitas (contenido SEO, entrada a la tienda/membresia) ----
  getBlogPosts(soloPublicados) {
    const data = load();
    let items = [...data.blogPosts].sort((a, b) => b.id - a.id);
    if (soloPublicados) items = items.filter((p) => p.publicado || (p.publicarEn && Date.parse(p.publicarEn) <= Date.now()));
    return items;
  },
  getBlogPost(id) {
    return load().blogPosts.find((p) => p.id === Number(id)) || null;
  },
  getBlogPostBySlug(slug) {
    return load().blogPosts.find((p) => p.slug === slug) || null;
  },
  addBlogPost(fields) {
    const data = load();
    const item = {
      id: nextId(data.blogPosts),
      titulo: '',
      resumen: '',
      contenido: '',
      imagen: '',
      imagenNombre: '',
      productoRelacionadoId: null,
      publicado: false,
      slug: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...fields,
    };
    item.slug = slugUnico(item.slug || item.titulo, data.blogPosts, item.id);
    data.blogPosts.push(item);
    save(data);
    return item;
  },
  updateBlogPost(id, patch) {
    const data = load();
    const item = data.blogPosts.find((p) => p.id === Number(id));
    if (!item) return null;
    if (typeof patch.slug === 'string' && patch.slug.trim()) {
      patch = { ...patch, slug: slugUnico(patch.slug, data.blogPosts, item.id) };
    } else if (Object.prototype.hasOwnProperty.call(patch, 'slug')) {
      // vacío: no se toca el slug existente para no romper ligas ya publicadas
      patch = { ...patch };
      delete patch.slug;
    }
    Object.assign(item, patch, { updatedAt: new Date().toISOString() });
    save(data);
    return item;
  },
  deleteBlogPost(id) {
    const data = load();
    const item = data.blogPosts.find((p) => p.id === Number(id));
    data.blogPosts = data.blogPosts.filter((p) => p.id !== Number(id));
    save(data);
    return item || null;
  },

  addProductoGaleriaImagen(id, { url, filename }) {
    const data = load();
    const item = data.products.find((p) => p.id === Number(id));
    if (!item) return null;
    if (!Array.isArray(item.galeria)) item.galeria = [];
    item.galeria.push({ id: nextId(item.galeria), url, filename: filename || null });
    save(data);
    return item;
  },
  deleteProductoGaleriaImagen(id, imagenId) {
    const data = load();
    const item = data.products.find((p) => p.id === Number(id));
    if (!item) return null;
    const eliminada = (item.galeria || []).find((g) => g.id === Number(imagenId));
    item.galeria = (item.galeria || []).filter((g) => g.id !== Number(imagenId));
    save(data);
    return eliminada || null;
  },

  // ---- Cursos y talleres ----
  getCursos() {
    const data = load();
    return [...data.cursos].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  },
  getCurso(id) {
    return load().cursos.find((c) => c.id === Number(id)) || null;
  },
  addCurso(fields) {
    const data = load();
    const item = {
      id: nextId(data.cursos),
      orden: data.cursos.length,
      modalidad: '',
      titulo: '',
      descripcion: '',
      precio: '',
      ...fields,
    };
    data.cursos.push(item);
    save(data);
    return item;
  },
  updateCurso(id, patch) {
    const data = load();
    const item = data.cursos.find((c) => c.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  deleteCurso(id) {
    const data = load();
    const item = data.cursos.find((c) => c.id === Number(id));
    data.cursos = data.cursos.filter((c) => c.id !== Number(id));
    save(data);
    return item;
  },

  // ---- Carrusel de imágenes del inicio (publicidad) ----
  getHeroCarrusel() {
    const data = load();
    return [...data.heroCarrusel].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  },
  addHeroCarruselImagen({ url, filename, titulo }) {
    const data = load();
    const item = {
      id: nextId(data.heroCarrusel),
      orden: data.heroCarrusel.length,
      url,
      filename: filename || null,
      titulo: titulo || '',
      createdAt: new Date().toISOString(),
    };
    data.heroCarrusel.push(item);
    save(data);
    return item;
  },
  updateHeroCarruselImagen(id, patch) {
    const data = load();
    const item = data.heroCarrusel.find((m) => m.id === Number(id));
    if (!item) return null;
    if (typeof patch.titulo === 'string') item.titulo = patch.titulo;
    save(data);
    return item;
  },
  deleteHeroCarruselImagen(id) {
    const data = load();
    const item = data.heroCarrusel.find((m) => m.id === Number(id));
    data.heroCarrusel = data.heroCarrusel.filter((m) => m.id !== Number(id));
    save(data);
    return item;
  },

  // ---- Promos semanales de talleres (carrusel de anuncios) ----
  // ---- Pedidos (Mercado Pago) ----
  // Embudo de /elige-tus-ebooks: { 'YYYY-MM-DD': { visita: n, ... } }.
  getEmbudoElige() {
    return load().eligeEmbudo || {};
  },
  sumarEmbudoElige(conteos) {
    const data = load();
    if (!data.eligeEmbudo) data.eligeEmbudo = {};
    Object.entries(conteos).forEach(([dia, pasos]) => {
      const d = data.eligeEmbudo[dia] || (data.eligeEmbudo[dia] = {});
      Object.entries(pasos).forEach(([paso, n]) => { d[paso] = (d[paso] || 0) + n; });
    });
    save();
  },
  getOrders() {
    const data = load();
    return [...data.orders].sort((a, b) => b.id - a.id);
  },
  getOrder(id) {
    return load().orders.find((o) => o.id === Number(id)) || null;
  },
  addOrder({ items, total, email, telefono, userId, viewToken, fbp, fbc, gclid, gbraid, wbraid }) {
    const data = load();
    const item = {
      id: nextId(data.orders),
      items,
      total,
      email: email || '',
      ...(telefono ? { telefono } : {}),
      userId: userId || null,
      estado: 'pendiente',
      mpPreferenceId: null,
      mpPaymentId: null,
      descargaToken: null,
      viewToken: viewToken || null,
      fbp: fbp || null,
      fbc: fbc || null,
      gclid: gclid || null,
      gbraid: gbraid || null,
      wbraid: wbraid || null,
      capiPurchaseEnviado: false,
      googleAdsEnviado: false,
      correoEnviado: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    data.orders.push(item);
    save(data);
    return item;
  },
  updateOrder(id, patch) {
    const data = load();
    const item = data.orders.find((o) => o.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch, { updatedAt: new Date().toISOString() });
    // Toda compra pagada entra a la lista de contactos (tambien la de
    // invitados, que no crean cuenta), para que no se queden fuera de los
    // correos a la comunidad.
    if (patch.estado === 'aprobado' && item.email) upsertContactoCampana(data, { email: item.email });
    save(data);
    return item;
  },
  getOrdersByUser(userId, email) {
    const data = load();
    const correo = (email || '').toLowerCase();
    return data.orders
      .filter((o) => o.userId === Number(userId) || (correo && (o.email || '').toLowerCase() === correo))
      .sort((a, b) => b.id - a.id);
  },

  // ---- Cobro por acceso a una clase en vivo (una sesion en especifico) ----
  // "fecha" identifica la sesion (la del proximo dia/hora configurados en
  // Contenido general): quien paga solo tiene acceso a ESA fecha, no a las
  // siguientes semanas — cada sesion nueva vuelve a cobrar si el admin deja
  // el interruptor encendido.
  tieneAccesoClaseEnVivo({ fecha, userId }) {
    if (!userId) return false;
    return load().accesosClaseEnVivo.some(
      (a) => a.fecha === fecha && a.userId === Number(userId)
    );
  },
  addAccesoClaseEnVivo({ fecha, userId, email, monto, orderId }) {
    const data = load();
    const item = {
      id: nextId(data.accesosClaseEnVivo),
      fecha,
      userId: userId || null,
      email: email || '',
      monto: monto || 0,
      orderId: orderId || null,
      createdAt: new Date().toISOString(),
    };
    data.accesosClaseEnVivo.push(item);
    save(data);
    return item;
  },

  // ---- Chat en vivo de la clase (una sesion en especifico, misma "fecha"
  // que identifica el acceso de pago) ----
  getChatClaseEnVivo(fecha) {
    return load()
      .chatClaseEnVivo.filter((m) => m.fecha === fecha)
      .sort((a, b) => a.id - b.id);
  },
  addMensajeChatClaseEnVivo({ fecha, userId, nombre, texto }) {
    const data = load();
    const item = {
      id: nextId(data.chatClaseEnVivo),
      fecha,
      userId: userId || null,
      nombre: (nombre || 'Alguien').trim().slice(0, 60),
      texto: String(texto || '').trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    data.chatClaseEnVivo.push(item);
    save(data);
    return item;
  },
  deleteMensajeChatClaseEnVivo(id) {
    const data = load();
    const item = data.chatClaseEnVivo.find((m) => m.id === Number(id));
    data.chatClaseEnVivo = data.chatClaseEnVivo.filter((m) => m.id !== Number(id));
    save(data);
    return item || null;
  },

  // ---- Cuentas de clientes ----
  getUserByEmail(email) {
    const correo = String(email || '').trim().toLowerCase();
    if (!correo) return null;
    return load().users.find((u) => u.email === correo) || null;
  },
  getUserById(id) {
    return load().users.find((u) => u.id === Number(id)) || null;
  },
  getUsers() {
    return [...load().users];
  },
  getUserByPreapprovalId(preapprovalId) {
    if (!preapprovalId) return null;
    return load().users.find((u) => u.membresiaPreapprovalId === preapprovalId) || null;
  },
  addUser({ email, passwordHash, nombre, telefono }) {
    const data = load();
    const item = {
      id: nextId(data.users),
      email: String(email).trim().toLowerCase(),
      passwordHash,
      nombre: nombre || '',
      telefono: telefono || '',
      fotoPerfilUrl: '',
      membresiaEstado: 'ninguna',
      membresiaPreapprovalId: '',
      membresiaActivaDesde: '',
      membresiaPrimeraActivacion: '',
      registroRecordatorioEnviado: false,
      membresiaOrigen: '',
      membresiaRegaloHasta: '',
      membresiaRegaloCancelada: false,
      regaloRecordatoriosEnviados: [],
      regaloRecetarioUrl: '',
      regaloRecetarioNombre: '',
      regaloPreapprovalId: '',
      regaloPayerId: '',
      regaloRechazado: false,
      createdAt: new Date().toISOString(),
    };
    data.users.push(item);
    upsertContactoCampana(data, { email: item.email, nombre: item.nombre, telefono: item.telefono });
    save(data);
    return item;
  },
  updateUser(id, patch) {
    const data = load();
    const item = data.users.find((u) => u.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  // Borra la cuenta (login/membresia) pero deja intacto su historial de
  // pedidos y cobros de membresia para la contabilidad — esos registros ya
  // guardan el correo por separado, no dependen de que el usuario exista.
  deleteUser(id) {
    const data = load();
    const item = data.users.find((u) => u.id === Number(id));
    if (!item) return null;
    data.users = data.users.filter((u) => u.id !== Number(id));
    save(data);
    return item;
  },

  // ---- Suscriptores del correo (footer) ----
  getSubscribers() {
    return [...load().subscribers].sort((a, b) => b.id - a.id);
  },
  addSubscriber(email) {
    const data = load();
    const correo = String(email || '').trim().toLowerCase();
    const existente = data.subscribers.find((s) => s.email === correo);
    if (existente) return { item: existente, nuevo: false };
    const item = {
      id: nextId(data.subscribers),
      email: correo,
      leadMagnetPaso: 0,
      leadMagnetProximoEnvio: null,
      unsubToken: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    data.subscribers.push(item);
    // Suscribirse al correo ya es en si mismo el consentimiento para
    // recibir campañas, asi que tambien alimenta esa lista.
    upsertContactoCampana(data, { email: item.email });
    save(data);
    return { item, nuevo: true };
  },
  updateSubscriber(id, patch) {
    const data = load();
    const item = data.subscribers.find((s) => s.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  // Se usa desde el link "dejar de recibir correos" al final de cada correo
  // del lead magnet: el token evita que cualquiera pueda dar de baja el
  // correo de otra persona solo adivinando su id.
  desuscribirSubscriberPorToken(id, token) {
    const data = load();
    const item = data.subscribers.find((s) => s.id === Number(id) && s.unsubToken === token);
    if (!item) return null;
    data.subscribers = data.subscribers.filter((s) => s.id !== Number(id));
    save(data);
    return item;
  },
  // Suscriptores a los que toca mandarles el siguiente correo de la
  // secuencia del lead magnet (paso 0 = receta gratis, ya se manda al
  // momento de suscribirse; 1-3 = nutricion hacia la membresia).
  getSubscribersParaLeadMagnet() {
    const data = load();
    const ahora = new Date().toISOString();
    return (data.subscribers || []).filter(
      (s) => s.leadMagnetProximoEnvio && s.leadMagnetProximoEnvio <= ahora
    );
  },
  // Cuentas que se registraron pero nunca se hicieron miembros, a los N
  // dias de crear la cuenta (y todavia no se les mando el recordatorio).
  getUsuariosParaRecordatorioMembresia(diasEspera) {
    const data = load();
    const limite = new Date(Date.now() - diasEspera * 24 * 60 * 60 * 1000).toISOString();
    return (data.users || []).filter(
      (u) => !u.registroRecordatorioEnviado && u.membresiaEstado !== 'activa' && u.createdAt <= limite
    );
  },

  // ---- Sedes (para el calendario de talleres presenciales) ----
  getSedes() {
    return [...load().sedes].sort((a, b) => a.id - b.id);
  },
  addSede(nombre) {
    const data = load();
    const item = {
      id: nextId(data.sedes),
      nombre: String(nombre || '').trim(),
      imagenFondo: '',
      // Para la futura pagina publica /talleres/<slug> ("sede con mapa"):
      // direccion en texto libre + un link de Google Maps listo para abrir.
      direccion: '',
      mapaLink: '',
    };
    data.sedes.push(item);
    save(data);
    return item;
  },
  updateSede(id, patch) {
    const data = load();
    const item = data.sedes.find((s) => s.id === Number(id));
    if (!item) return null;
    if (typeof patch.nombre === 'string') item.nombre = patch.nombre.trim();
    if (typeof patch.imagenFondo === 'string') item.imagenFondo = patch.imagenFondo;
    if (typeof patch.direccion === 'string') item.direccion = patch.direccion.trim();
    if (typeof patch.mapaLink === 'string') item.mapaLink = patch.mapaLink.trim();
    save(data);
    return item;
  },
  deleteSede(id) {
    const data = load();
    data.sedes = data.sedes.filter((s) => s.id !== Number(id));
    data.sesionesTaller = data.sesionesTaller.filter((s) => s.sedeId !== Number(id));
    save(data);
  },

  // ---- Calendario de talleres presenciales ----
  // Cada sesion es "el Taller": ademas de fecha/sede/horario, desde aqui se
  // configura el precio, el anticipo y el cupo real para la futura pagina
  // publica por slug (/talleres/<slug>) y el checkout con Mercado Pago.
  getSesionesTaller(sedeId) {
    const data = load();
    let items = [...data.sesionesTaller];
    if (sedeId) items = items.filter((s) => s.sedeId === Number(sedeId));
    return items
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.orden ?? 0) - (b.orden ?? 0))
      .map((s) => conTemario({ ...s, cupoRestante: cupoRestanteTaller(data, s.id) }));
  },
  getSesionTallerPorSlug(slug) {
    const data = load();
    const item = data.sesionesTaller.find((s) => s.slug === slug)
      || data.sesionesTaller.find((s) => Array.isArray(s.slugsAnteriores) && s.slugsAnteriores.includes(slug));
    if (!item) return null;
    return conTemario({ ...item, cupoRestante: cupoRestanteTaller(data, item.id) });
  },
  addSesionTaller({ sedeId, fecha, titulo, estado, horario, descripcion, queAprendes, fotoUrl, precioTotal, anticipo, cupoMaximo, hojaSheets }) {
    const data = load();
    const mismaFecha = data.sesionesTaller.filter((s) => s.sedeId === Number(sedeId) && s.fecha === fecha);
    const sede = data.sedes.find((s) => s.id === Number(sedeId));
    const tituloLimpio = String(titulo || '').trim();
    const item = {
      id: nextId(data.sesionesTaller),
      sedeId: Number(sedeId),
      fecha,
      titulo: tituloLimpio,
      estado: estado || 'disponible',
      horario: String(horario || '').trim(),
      orden: mismaFecha.length,
      slug: slugUnicoSesionTaller(data, titulo),
      descripcion: String(descripcion || '').trim(),
      queAprendes: String(queAprendes || '').trim(),
      fotoUrl: String(fotoUrl || '').trim(),
      precioTotal: Number(precioTotal) || 0,
      anticipo: Number(anticipo) || 0,
      // null = sin limite configurado todavia (no bloquea inscripciones,
      // para no romper sesiones que se crearon antes de este campo).
      cupoMaximo: cupoMaximo === '' || cupoMaximo == null ? null : Number(cupoMaximo) || 0,
      // Nombre de la pestaña en el Sheet "Inscritos 2026": por defecto el
      // titulo del taller (sin el numero del slug, que solo existe para que
      // la URL sea unica) mas " div" si la sede es Division del Norte — se
      // puede corregir aqui si la pestaña real se llama distinto (ver
      // docs/google-sheets.md).
      hojaSheets: String(hojaSheets || '').trim() || `${tituloLimpio}${esSedeDivision(sede && sede.nombre) ? ' div' : ''}`,
    };
    data.sesionesTaller.push(item);
    save(data);
    return item;
  },
  updateSesionTaller(id, patch) {
    const data = load();
    const item = data.sesionesTaller.find((s) => s.id === Number(id));
    if (!item) return null;
    if (typeof patch.titulo === 'string') {
      item.titulo = patch.titulo;
      // El slug no se recalcula solo porque cambio el titulo (romperia
      // links ya compartidos) — solo si lo piden explicitamente.
    }
    if (typeof patch.slug === 'string' && patch.slug.trim()) {
      const anterior = item.slug;
      item.slug = slugUnicoSesionTaller(data, patch.slug, item.id);
      if (anterior && anterior !== item.slug) item.slugsAnteriores = [...(item.slugsAnteriores || []), anterior];
    }
    if (typeof patch.estado === 'string') item.estado = patch.estado;
    if (typeof patch.fecha === 'string') item.fecha = patch.fecha;
    if (typeof patch.horario === 'string') item.horario = patch.horario;
    if (typeof patch.descripcion === 'string') item.descripcion = patch.descripcion;
    if (typeof patch.queAprendes === 'string') item.queAprendes = patch.queAprendes;
    if (typeof patch.fotoUrl === 'string') item.fotoUrl = patch.fotoUrl;
    // eBook del mismo tema para el correo de gracias (vacio = se elige solo
    // por el nombre del taller).
    if (patch.ebookRelacionadoId !== undefined) item.ebookRelacionadoId = Number(patch.ebookRelacionadoId) || null;
    if (typeof patch.hojaSheets === 'string') item.hojaSheets = patch.hojaSheets.trim();
    if (patch.precioTotal !== undefined) item.precioTotal = Number(patch.precioTotal) || 0;
    if (patch.anticipo !== undefined) item.anticipo = Number(patch.anticipo) || 0;
    if (patch.cupoMaximo !== undefined) {
      item.cupoMaximo = patch.cupoMaximo === '' || patch.cupoMaximo === null ? null : Number(patch.cupoMaximo) || 0;
    }
    save(data);
    return item;
  },
  // Cancelar / volver a abrir un taller desde /admin (Alexa, 19 nov 2026).
  // Un taller cancelado sigue existiendo (sus inscritos no se pierden),
  // pero ya no sale en ninguna pagina publica ni acepta inscripciones.
  cancelarSesionTaller(id, cancelado, por) {
    const data = load();
    const item = data.sesionesTaller.find((s) => s.id === Number(id));
    if (!item) return null;
    item.cancelado = !!cancelado;
    item.canceladoEn = cancelado ? new Date().toISOString() : null;
    item.canceladoPor = cancelado ? String(por || '').slice(0, 60) : '';
    save(data);
    return { ...item, cupoRestante: cupoRestanteTaller(data, item.id) };
  },
  deleteSesionTaller(id) {
    const data = load();
    data.sesionesTaller = data.sesionesTaller.filter((s) => s.id !== Number(id));
    save(data);
  },
  // Talleres "fantasma": titulo que es solo un numero de 1 o 2 digitos — la
  // huella de un bug ya corregido en el lector del calendario fisico (una
  // fila de numeros de dia de fin de mes, ej. "26,27,28,29,30,31,1", se leia
  // mal como nombres de taller). Se exponen aparte (sin borrar solos) para
  // que se puedan revisar antes de borrarlos de verdad.
  getSesionesTallerConTituloInvalido() {
    return this.getSesionesTaller().filter((s) => /^\d{1,2}$/.test(String(s.titulo || '').trim()));
  },
  borrarSesionesTallerPorId(ids) {
    const idsNum = new Set((ids || []).map(Number));
    const data = load();
    const antes = data.sesionesTaller.length;
    data.sesionesTaller = data.sesionesTaller.filter((s) => !idsNum.has(s.id));
    save(data);
    return { borradas: antes - data.sesionesTaller.length };
  },
  // Vista previa + borrado de un rango de fechas del calendario (para
  // recuperarse de datos mal importados, ej. el bug de fin de mes ya
  // corregido en syncCalendarioTalleres.js). NUNCA borra una sesion que ya
  // tenga alguna inscripcion ligada (pagada o no) — esas quedan
  // "protegidas" para revisar a mano, por si hay una venta real de por
  // medio. Pensado para usarse junto con sincronizarCalendarioFisico():
  // borrar el rango sucio y volver a sincronizar, ya con el lector
  // corregido, recrea las sesiones limpias solas.
  getResumenRangoSesionesTaller(desde, hasta) {
    const data = load();
    const sedesPorId = new Map(data.sedes.map((s) => [s.id, s]));
    const conInscripcion = new Set(data.inscripcionesTaller.map((i) => i.sesionTallerId));
    const enRango = data.sesionesTaller
      .filter((s) => s.fecha >= desde && s.fecha <= hasta)
      .map((s) => ({ ...s, sede: (sedesPorId.get(s.sedeId) || {}).nombre || '' }));
    return {
      protegidas: enRango.filter((s) => conInscripcion.has(s.id)),
      borrables: enRango.filter((s) => !conInscripcion.has(s.id)),
    };
  },
  borrarSesionesTallerEnRango(desde, hasta) {
    const data = load();
    const conInscripcion = new Set(data.inscripcionesTaller.map((i) => i.sesionTallerId));
    const antes = data.sesionesTaller.length;
    data.sesionesTaller = data.sesionesTaller.filter((s) => {
      const enRango = s.fecha >= desde && s.fecha <= hasta;
      return !(enRango && !conInscripcion.has(s.id));
    });
    save(data);
    return { borradas: antes - data.sesionesTaller.length };
  },
  // Da de alta varias sesiones de un jalon: pegadas a mano desde /admin
  // ("Importar calendario de un mes") o leidas solas del calendario fisico
  // en Google Sheets (ver src/syncCalendarioTalleres.js). Si la sede no
  // existe todavia, se crea sola. Si ya existe una sesion identica (misma
  // sede + fecha + titulo), se salta — nunca se duplica ni se toca una que
  // ya existia (para no arriesgar inscripciones/pagos ya hechos), asi que
  // es seguro correrlo mas de una vez sobre la misma lista, a mano o solo
  // todos los dias.
  importarSesionesTaller(filas, { precioTotal, anticipo, cupoMaximo } = {}) {
    const sedesExistentes = this.getSedes();
    const sedesPorNombre = new Map(sedesExistentes.map((s) => [slugZona(s.nombre), s]));
    const sesionesExistentes = this.getSesionesTaller();

    const creadas = [];
    const saltadas = [];
    const errores = [];

    (filas || []).forEach((fila, i) => {
      const sedeNombre = String(fila.sede || '').trim();
      const fecha = String(fila.fecha || '').trim();
      const titulo = String(fila.titulo || '').trim();
      const horarioPedido = String(fila.horario || '').trim().toLowerCase();
      const horario = horarioPedido === 'tarde' ? HORARIOS_VALIDOS_TALLER[1] : HORARIOS_VALIDOS_TALLER[0];

      if (!sedeNombre || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !titulo) {
        errores.push(`Fila ${i + 1}: falta sede, fecha (AAAA-MM-DD) o título.`);
        return;
      }

      let sede = sedesPorNombre.get(slugZona(sedeNombre));
      if (!sede) {
        sede = this.addSede(sedeNombre);
        sedesPorNombre.set(slugZona(sede.nombre), sede);
      }

      const yaExiste = sesionesExistentes.some(
        (s) => s.sedeId === sede.id && s.fecha === fecha && slugZona(s.titulo) === slugZona(titulo)
      );
      if (yaExiste) {
        saltadas.push(`${sedeNombre} · ${fecha} · ${titulo} (ya existía)`);
        return;
      }

      const nueva = this.addSesionTaller({
        sedeId: sede.id,
        fecha,
        titulo,
        horario,
        estado: 'disponible',
        precioTotal: precioTotal ?? 0,
        anticipo: anticipo ?? 0,
        cupoMaximo: cupoMaximo ?? null,
      });
      sesionesExistentes.push(nueva);
      creadas.push(`${sedeNombre} · ${fecha} · ${titulo}`);
    });

    return { creadas, saltadas, errores };
  },

  // El calendario fisico sincroniza SOLO (cada 30 min, ver
  // automatizacionesTaller.js) y compara titulos EXACTOS (slugZona) para no
  // duplicar — pero el nombre corto que Manuel escribe a mano en su Excel
  // (ej. "Cheesecake") casi nunca es identico al nombre completo con el que
  // se dio de alta el taller aqui (ej. "Cheesecakes Horneados"), asi que
  // cada sincronizacion puede volver a crear una sesion corta y vacia (sin
  // foto ni descripcion) al lado de la buena. Esto se llama DESPUES de cada
  // sincronizacion (mismo ciclo): por sede+fecha+palabra clave en el titulo
  // (nunca sede+fecha solamente, porque varios talleres de este lote
  // comparten horario en la misma sede) encuentra TODAS las sesiones de
  // cada taller, se queda con la que ya tenga foto (o la crea si de plano
  // no hay ninguna) y fusiona el resto en esa — para que sea el mismo
  // resultado sin importar cual sesion sobrevivio en pasadas anteriores.
  asegurarTalleresNov26S1() {
    const data = load();
    const SEED_DIR_TALLERES = path.join(__dirname, '..', 'seed-archivos', 'talleres-nov26-s1');
    const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const sedePorNombre = (nombre) => (data.sedes || []).find((s) => normalizar(s.nombre).includes(nombre));
    const sedeNativitas = sedePorNombre('nativitas');
    const sedeDivision = sedePorNombre('division');
    const copiarImagen = (archivo) => {
      const origen = path.join(SEED_DIR_TALLERES, archivo);
      if (!fs.existsSync(origen)) return '';
      const destino = `${crypto.randomUUID()}${path.extname(archivo)}`;
      fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
      return `/uploads/${destino}`;
    };
    const HORARIO_MANANA = '10:00 am – 2:00 pm';
    const HORARIO_TARDE = '4:00 pm – 8:00 pm';
    const DEFINICIONES_NOV26_S1 = [
      {
        sede: sedeNativitas, clave: 'cheesecake', titulo: 'Cheesecakes Horneados',
        fechas: ['2026-11-05', '2026-11-07'], horario: HORARIO_MANANA, imagen: 'cheesecake.jpg',
        descripcion: 'El cheesecake horneado, cremoso y sin una sola grieta. New York clásico, zarzamora con compota casera y estilo tortuga. Base firme, batido sin aire y horneado a baño maría. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 3 cheesecakes: New York Clásico, Zarzamora con mermelada natural y Estilo Tortuga. Además aprendes la base de galleta firme, el batido sin aire, el horneado a baño maría sin grietas, y el enfriado, desmolde y conservación.',
      },
      {
        sede: sedeNativitas, clave: 'chocolat', titulo: 'Chocolatería Básica',
        fechas: ['2026-11-05', '2026-11-07'], horario: HORARIO_MANANA, imagen: 'chocolate.jpg',
        descripcion: 'El chocolate se trabaja con técnica, no con suerte. Trufas, rocas, enjambres y tortugas. Más el fundido sin errores y una ganache que no se corta. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas trufas, rocas, enjambres y tortugas. Además aprendes a distinguir cobertura real de sucedáneo, el fundido controlado sin quemar el chocolate, la ganache (emulsión estable y proporciones), qué hacer si se corta el chocolate, y conservación y empaque.',
      },
      {
        sede: sedeNativitas, clave: 'vela', titulo: 'Velas Comestibles',
        fechas: ['2026-11-06', '2026-11-08'], horario: HORARIO_MANANA, imagen: 'velas.jpg',
        descripcion: 'Parece una vela. Se enciende. Y se come. Tres velas comestibles: de mantequilla, de chocolate y de frutos rojos. Con mecha comestible y control de flama. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 3 velas comestibles: base de mantequilla, base de chocolate y de frutos rojos. Además aprendes mecha comestible y control de flama, estabilización de la grasa, decoración de cada vela, y conservación y cadena de frío.',
      },
      {
        sede: sedeNativitas, clave: 'agua', titulo: 'Aguas Michoacanas',
        fechas: ['2026-11-06', '2026-11-08'], horario: HORARIO_MANANA, imagen: 'aguas.jpg',
        descripcion: 'El agua fresca que no se pone aguada ni se va al fondo. 14 aguas: 8 clásicas estilo Michoacana y 6 gourmet de autor. Más el punto de dulzor de la base, contando el hielo. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 14 aguas: horchata, jamaica, limón con chía, tamarindo, fresa con leche, melón, piña colada y mango con chile (clásicas), más jamaica con lavanda, pepino con menta y limón, piña con albahaca y jengibre, guayaba con flor de jamaica, maracuyá con hierbabuena y coco tostado con vainilla (gourmet). Además aprendes el punto de dulzor contando el hielo, que la fruta no se vaya al fondo ni se oxide, y conservación de cada agua.',
      },
      {
        sede: sedeNativitas, clave: 'charcuter', titulo: 'Tablas de Charcutería',
        fechas: ['2026-11-07'], horario: HORARIO_TARDE, imagen: 'charcuteria.jpg',
        descripcion: 'La tabla que se roba la reunión. Rosas de charcutería, plisados en abanico, geometría en quesos y zonificación para que luzca llena. Taller vespertino de 4 horas, para principiantes.',
        queAprendes: 'Armas tu propia tabla de 15x25 cm con rosas de charcutería, plisados en abanico, geometría en quesos y zonificación estética. Además aprendes elección de quesos y carnes frías, corte de quesos según su textura, y conservación y empaque para llevar.',
      },
      {
        sede: sedeNativitas, clave: 'carnita', titulo: 'Carnitas',
        fechas: ['2026-11-08'], horario: HORARIO_MANANA, imagen: 'carnitas.jpg',
        descripcion: 'Carnitas doradas por fuera y jugosas por dentro. La receta completa, más las salsas y los nopales que las acompañan. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas carnitas completas, las salsas que las acompañan y nopales. Además aprendes selección de cortes, manejo de grasa y temperatura, el punto dorado sin resecar la carne, y conservación.',
      },
      {
        sede: sedeDivision, clave: 'galleta', titulo: 'Galletas NY',
        fechas: ['2026-11-05', '2026-11-07'], horario: HORARIO_MANANA, imagen: 'galletasny.jpg',
        descripcion: 'La galleta gruesa estilo Nueva York, con el centro suave. Cinco rellenas: conejito de chocolate, red velvet, volcán de chocolate y avellana, caramelo especiado y carrot cake. Masa que no se extiende, reposo en frío y el punto exacto de horneado. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 5 galletas rellenas: conejito de chocolate, corazón red velvet, volcán de chocolate y avellana, caramelo especiado y carrot cake. Además aprendes la masa que no se extiende en el horno, reposo en frío y porcionado, el punto de horneado para un centro suave, y conservación y empaque.',
      },
      {
        sede: sedeDivision, clave: 'tiramis', titulo: 'Tiramisú Douyin',
        fechas: ['2026-11-06', '2026-11-08'], horario: HORARIO_MANANA, imagen: 'tiramisu.jpg',
        descripcion: 'El tiramisú que está arrasando en redes. Cuatro sabores: mango, frutos rojos, cookies and cream y pistacho. En molde, con capas visibles. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas tiramisú en 4 sabores: mango, frutos rojos, cookies and cream y pistacho. Además aprendes crema estable que no se escurre, capas visibles y parejas en molde, remojo justo de la base, y conservación en frío.',
      },
    ];
    let cambios = 0;
    DEFINICIONES_NOV26_S1.forEach((def) => {
      if (!def.sede) return; // sede no encontrada: no crea nada a ciegas
      def.fechas.forEach((fecha) => {
        const encontradas = data.sesionesTaller.filter((s) => s.sedeId === def.sede.id && s.fecha === fecha
          && normalizar(s.titulo).includes(def.clave));
        // Sobreviviente: la que ya tenga foto; si ninguna, la de titulo mas
        // largo (la version rica siempre es mas descriptiva que la del
        // calendario fisico, ej. "Tablas de Charcutería" vs "Tablas
        // Charcuteria"); si sigue empatado, la mas vieja (id mas chico).
        let sobreviviente = encontradas.find((s) => s.fotoUrl)
          || [...encontradas].sort((a, b) => b.titulo.length - a.titulo.length || a.id - b.id)[0];
        if (!sobreviviente) {
          const mismaFecha = data.sesionesTaller.filter((s) => s.sedeId === def.sede.id && s.fecha === fecha);
          sobreviviente = {
            id: nextId(data.sesionesTaller),
            sedeId: def.sede.id,
            fecha,
            titulo: def.titulo,
            estado: 'disponible',
            horario: def.horario,
            orden: mismaFecha.length,
            slug: slugUnicoSesionTaller(data, def.titulo),
            descripcion: '',
            queAprendes: '',
            fotoUrl: '',
            precioTotal: 0,
            anticipo: 0,
            cupoMaximo: null,
            hojaSheets: `${def.titulo}${esSedeDivision(def.sede.nombre) ? ' div' : ''}`,
          };
          data.sesionesTaller.push(sobreviviente);
          cambios += 1;
        }
        // Si sobrevivio la version corta del calendario fisico (ej.
        // "Tablas Charcuteria"), se sube de nivel al titulo completo — solo
        // hacia arriba, nunca se acorta un titulo que el equipo ya haya
        // dejado igual o mas largo a mano.
        if (sobreviviente.titulo.length < def.titulo.length) { sobreviviente.titulo = def.titulo; cambios += 1; }
        if (!sobreviviente.fotoUrl) { sobreviviente.fotoUrl = copiarImagen(def.imagen); cambios += 1; }
        if (!sobreviviente.descripcion) { sobreviviente.descripcion = def.descripcion; cambios += 1; }
        if (!sobreviviente.queAprendes) { sobreviviente.queAprendes = def.queAprendes; cambios += 1; }
        if (!sobreviviente.precioTotal) { sobreviviente.precioTotal = 1049; cambios += 1; }
        if (!sobreviviente.anticipo) { sobreviviente.anticipo = 400; cambios += 1; }
        if (sobreviviente.cupoMaximo == null) { sobreviviente.cupoMaximo = 20; cambios += 1; }
        encontradas.filter((s) => s.id !== sobreviviente.id).forEach((dup) => {
          (data.inscripcionesTaller || []).forEach((i) => {
            if (i.sesionTallerId === dup.id) i.sesionTallerId = sobreviviente.id;
          });
          data.sesionesTaller = data.sesionesTaller.filter((s) => s.id !== dup.id);
          cambios += 1;
        });
      });
    });
    if (cambios) save(data);
    return cambios;
  },

  // Semanas 2 a 4 de noviembre 2026 (12 al 29). Mismo mecanismo y mismas
  // reglas de fusion que asegurarTalleresNov26S1: el calendario fisico
  // sincroniza solo cada 30 min con titulos cortos ("Cheesecakes") y esto
  // deja una sola sesion por taller/fecha, con la version completa.
  //
  // Las fechas salen del calendario oficial de noviembre que Manuel paso el
  // 28 oct (una imagen por sede), no de notas viejas. Manzanas Navidenas y
  // Galleta Decorada Navidena NO van aqui: quedaron en espera porque falta
  // la foto de sus disenos.
  //
  // La foto: los talleres que ya tienen foto de producto (fotoReal) la
  // usan; los demas se quedan con el arte del anuncio, para que la pagina
  // no salga vacia el dia que el anuncio empieza a mandar gente.
  //
  // Cinco talleres se repiten en la semana 1 y ahi ya tenian foto, asi que
  // apuntan al mismo archivo en talleres-nov26-s1 en vez de copiarlo: una
  // sola foto por taller, sin dos versiones que se puedan desfasar.
  //
  // Cuando llega una foto de producto para un taller que traia el arte, se
  // cambia sola. El cambio se hace SOLO si la foto que tiene hoy es byte
  // por byte el arte que pusimos nosotros (se compara la huella sha256):
  // una foto subida a mano desde /admin nunca se pisa.
  // Ajustes al calendario de noviembre 2026 que pidio Manuel el 4 nov:
  // Manzanas Navidenas de Division va el jueves 26 (no el miercoles 25) y
  // Galleta Decorada Navidena se da en Nativitas el 26 y el 28. Corre en
  // cada revision porque la sincronizacion con la hoja del calendario puede
  // volver a crear la del 25; esa solo se quita si nadie se ha inscrito.
  ajustarCalendarioNov26() {
    const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const sedes = this.getSedes();
    const division = sedes.find((x) => normalizar(x.nombre).includes('division'));
    const nativitas = sedes.find((x) => normalizar(x.nombre).includes('nativitas'));
    const sesiones = () => this.getSesionesTaller();
    const buscar = (sede, fecha, clave) => sesiones().find((x) => sede && x.sedeId === sede.id && x.fecha === fecha && normalizar(x.titulo).includes(clave));
    const inscritos = (id) => this.getInscripcionesTaller().filter((i) => i.sesionTallerId === id).length;
    let cambios = 0;
    const m25 = buscar(division, '2026-11-25', 'manzana');
    if (m25) {
      if (!buscar(division, '2026-11-26', 'manzana')) { this.updateSesionTaller(m25.id, { fecha: '2026-11-26' }); cambios++; }
      else if (!inscritos(m25.id)) { this.deleteSesionTaller(m25.id); cambios++; }
    }
    const c = this.getContent();
    ['2026-11-26', '2026-11-28'].forEach((fecha) => {
      if (nativitas && !buscar(nativitas, fecha, 'galleta decorada')) {
        this.addSesionTaller({
          sedeId: nativitas.id, fecha, titulo: 'Galleta Decorada Navideña', horario: '10:00 am – 2:00 pm',
          precioTotal: c.taller_precio_default, anticipo: c.taller_anticipo_default, cupoMaximo: c.taller_cupo_default,
        });
        cambios++;
      }
    });
    return cambios;
  },
  asegurarTalleresNov26S2a4() {
    const data = load();
    const SEED_DIR_TALLERES = path.join(__dirname, '..', 'seed-archivos', 'talleres-nov26-s2a4');
    const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const sedePorNombre = (nombre) => (data.sedes || []).find((s) => normalizar(s.nombre).includes(nombre));
    const sedeNativitas = sedePorNombre('nativitas');
    const sedeDivision = sedePorNombre('division');
    const copiarImagen = (archivo) => {
      const origen = path.join(SEED_DIR_TALLERES, archivo);
      if (!fs.existsSync(origen)) return '';
      const destino = `${crypto.randomUUID()}${path.extname(archivo)}`;
      fs.copyFileSync(origen, path.join(UPLOAD_DIR, destino));
      return `/uploads/${destino}`;
    };
    // Huella del contenido, para saber si la foto que tiene hoy la sesion
    // sigue siendo EXACTAMENTE el arte provisional que pusimos nosotros. Si
    // alguien subio otra desde /admin la huella ya no coincide y no se
    // toca: nunca se pisa una foto puesta a mano.
    const huella = (ruta) => {
      try { return crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex'); }
      catch (e) { return ''; }
    };
    const sigueSiendoNuestroArte = (fotoUrl, archivoArte) => {
      if (!fotoUrl || !fotoUrl.startsWith('/uploads/')) return false;
      const actual = path.join(UPLOAD_DIR, path.basename(fotoUrl));
      const arte = path.join(SEED_DIR_TALLERES, archivoArte);
      if (!fs.existsSync(actual) || !fs.existsSync(arte)) return false;
      const h = huella(actual);
      return !!h && h === huella(arte);
    };
    const HORARIO_MANANA = '10:00 am – 2:00 pm';
    const HORARIO_TARDE = '4:00 pm – 8:00 pm';
    const DEFINICIONES_NOV26_S2A4 = [
      {
        sede: sedeNativitas, clave: 'tiramis', titulo: 'Tiramisú Douyin',
        fechas: ['2026-11-12', '2026-11-14'], horario: HORARIO_MANANA, imagen: '20261112_TiramisuDouyin_NATIVITAS_1x1.jpg', fotoReal: '../talleres-nov26-s1/tiramisu.jpg',
        descripcion: 'El tiramisú en molde con capas visibles que se volvió tendencia. Aprende a hacerlo en cuatro sabores, con una crema estable que no se escurre. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas tiramisú en 4 sabores: mango, frutos rojos, cookies and cream y pistacho. Además aprendes crema estable que no se escurre, capas visibles y parejas en molde, remojo justo de la base, y conservación en frío.',
      },
      {
        sede: sedeNativitas, clave: 'sushi', titulo: 'Sushi para Principiantes',
        fechas: ['2026-11-12', '2026-11-15'], horario: HORARIO_MANANA, imagen: '20261112_Sushi_NATIVITAS_1x1.jpg', fotoReal: 'fotos/sushi.jpg',
        descripcion: 'Sushi en casa, aunque nunca lo hayas hecho. Desde el arroz hasta el corte perfecto. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas arroz shari (cocción y sazonado), rollo con alga por dentro, rollo con alga por fuera, sushi frito, y armas tus propios rollos con surimi, camarón, queso y verduras. Además aprendes técnicas de enrollado y cortes uniformes.',
      },
      {
        sede: sedeNativitas, clave: 'galletas ny', titulo: 'Galletas NY',
        fechas: ['2026-11-13', '2026-11-15'], horario: HORARIO_MANANA, imagen: '20261113_GalletasNY_NATIVITAS_1x1.jpg', fotoReal: '../talleres-nov26-s1/galletasny.jpg',
        descripcion: 'La galleta gruesa estilo Nueva York, con orilla dorada y centro suave. Aprende a hacer una masa que no se extiende en el horno y a sacarla en el punto exacto. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 5 galletas rellenas: conejito de chocolate intenso con relleno cremoso, corazón red velvet, volcán de chocolate y avellana con centro líquido, caramelo de galleta especiada y carrot cake rellena. Además aprendes la masa que no se extiende en el horno, reposo en frío y porcionado, el punto de horneado para un centro suave, y conservación y empaque.',
      },
      {
        sede: sedeNativitas, clave: 'fresas cubiertas', titulo: 'Fresas Cubiertas',
        fechas: ['2026-11-13', '2026-11-14'], horario: HORARIO_MANANA, imagen: '20261113_FresasCubiertas_NATIVITAS_1x1.jpg', fotoReal: 'fotos/fresas-cubiertas.jpg',
        descripcion: 'Fresas cubiertas que se ven de aparador: limpias, brillantes y en tendencia. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Aprendes a preparar la fresa para que no sude ni se eche a perder, el fundido y manejo de la cobertura, la inmersión limpia sin "pie" ni burbujas, y decoración en tendencia: hilado, doble baño, colorantes liposolubles, matizadores metálicos y toppings crocantes.',
      },
      {
        sede: sedeNativitas, clave: 'mixiote', titulo: 'Mixiotes',
        fechas: ['2026-11-15'], horario: HORARIO_MANANA, imagen: '20261115_Mixiotes_NATIVITAS_1x1.jpg', fotoReal: 'fotos/mixiotes.jpg',
        descripcion: 'Mixiotes como los de casa de la abuela. El sabor tradicional, paso a paso. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas mixiotes de carnero o cerdo, el recado para hacerlos, nopales y salsas para acompañar.',
      },
      {
        sede: sedeNativitas, clave: 'pasteler', titulo: 'Pastelería Básica',
        fechas: ['2026-11-19', '2026-11-21'], horario: HORARIO_MANANA, imagen: '20261119_PasteleriaBasica_NATIVITAS_1x1.jpg', fotoReal: 'fotos/pasteleria-basica.jpg',
        descripcion: 'Si siempre quisiste hacer pasteles, empieza aquí. Tu primer pastel, bien hecho. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas bizcochos de vainilla, chocolate y naranja. Además aprendes coberturas (chantilly, ganache y glaseado) y el montaje del pastel.',
      },
      {
        sede: sedeNativitas, clave: 'laminado', titulo: 'Panes Laminados',
        fechas: ['2026-11-19', '2026-11-22'], horario: HORARIO_MANANA, imagen: '20261119_PanesLaminados_NATIVITAS_1x1.jpg', fotoReal: 'fotos/panes-laminados.jpg',
        descripcion: 'Panes laminados de panadería fina, con masa danesa de capas perfectas. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas carteras, cuernitos, corbatas y chocolatines. Además aprendes la masa danesa desde cero.',
      },
      {
        sede: sedeNativitas, clave: 'galleter', titulo: 'Galletería Fina para Venta',
        fechas: ['2026-11-20', '2026-11-21'], horario: HORARIO_MANANA, imagen: '20261120_GalleteriaFina_NATIVITAS_1x1.jpg', fotoReal: 'fotos/galleteria-fina.jpg',
        descripcion: 'Galletería fina con acabado profesional. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas galletas de bases versátiles, alfajores suaves y rellenos, tartinas con toppings, y garabatos crujientes cubiertos de chocolate.',
      },
      {
        sede: sedeNativitas, clave: 'bombon', titulo: 'Bombonería',
        fechas: ['2026-11-20', '2026-11-22'], horario: HORARIO_MANANA, imagen: '20261120_Bomboneria_NATIVITAS_1x1.jpg', fotoReal: 'fotos/bomboneria.jpg',
        descripcion: 'Bombones de vaciado, como de chocolatería, con técnica profesional. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas bombones de maracuyá (tropical, fresco y equilibrado), mango con chile (dulce con un toque picante) y crema de avellana (suave y cremosa). Además aprendes la técnica de bombones de vaciado.',
      },
      {
        sede: sedeNativitas, clave: 'coctel', titulo: 'Coctelería de Barrio',
        fechas: ['2026-11-21'], horario: HORARIO_TARDE, imagen: '20261121_CocteleriaDeBarrio_NATIVITAS_1x1.jpg', fotoReal: 'fotos/cocteleria-de-barrio.jpg',
        descripcion: 'Los clásicos de la fiesta, desde cero. Taller vespertino de 4 horas. Solo mayores de 18 años.',
        queAprendes: 'Preparas mojito de frutos de temporada, submarinos de ron (4 versiones), michelada clásica y cubana, azulito, pulque de sabores, aguas locas "finas", veneno (petróleo) desde cero, clamatos preparados y bloody mary, y cocteles sorpresa. Además aprendes técnicas básicas de coctelería, combinación de sabores y manejo de hielo y mezclas.',
      },
      {
        sede: sedeNativitas, clave: 'barbacoa', titulo: 'Barbacoa',
        fechas: ['2026-11-22'], horario: HORARIO_MANANA, imagen: '20261122_Barbacoa_NATIVITAS_1x1.jpg', fotoReal: 'fotos/barbacoa.jpg',
        descripcion: 'Barbacoa de domingo, hecha por ti: suave, deshebrada y con su consomé. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas barbacoa de res tradicional, adobo especial de chiles y especias, consomé con garbanzo y arroz, tacos de barbacoa, y salsa borracha con pulque y salsa verde. Además aprendes marinado y adobo tradicional, uso de hojas de plátano y sellado, cocción para carne suave y deshebrada, y consomé con sabor profundo.',
      },
      {
        sede: sedeNativitas, clave: 'roles', titulo: 'Roles Gourmet',
        fechas: ['2026-11-26', '2026-11-29'], horario: HORARIO_MANANA, imagen: '20261126_RolesGourmet_NATIVITAS_1x1.jpg', fotoReal: 'fotos/roles-gourmet.jpg',
        descripcion: 'Roles esponjosos en cinco sabores, con cinco glaseados para combinar. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 5 roles: clásico de canela, chocolate, queso con zarzamora, matcha y manzana caramelizada. Además aprendes 5 glaseados (clásico, chocolate, queso crema, limón y caramelo), masa suave y esponjosa, fermentación para volumen y textura, y horneado parejo y conservación.',
      },
      {
        sede: sedeNativitas, clave: 'nixtamal', titulo: 'Nixtamalización',
        fechas: ['2026-11-27', '2026-11-28'], horario: HORARIO_MANANA, imagen: '20261127_Nixtamalizacion_NATIVITAS_1x1.jpg', fotoReal: 'fotos/nixtamalizacion.jpg',
        descripcion: 'Masa de maíz hecha por ti, desde el grano. Del maíz a la masa, y de la masa a la mesa. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas nixtamal y masa desde cero, tortillas, sopes, quesadillas y gorditas.',
      },
      {
        sede: sedeNativitas, clave: 'vintage', titulo: 'Pastel Vintage',
        fechas: ['2026-11-27', '2026-11-29'], horario: HORARIO_MANANA, imagen: '20261127_PastelVintage_NATIVITAS_1x1.jpg', fotoReal: 'fotos/pastel-vintage.jpg',
        descripcion: 'El pastel vintage que está de vuelta: la tendencia retro más dulce. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas bizcochos desde cero y el montaje y decoración estilo vintage. Además aprendes modelaje y coloración para acabados únicos, boquillas para bordes ondulados, guirnaldas y flores en relieve, y combinación de colores pastel y adornos elegantes.',
      },
      {
        sede: sedeDivision, clave: 'vela', titulo: 'Velas Comestibles',
        fechas: ['2026-11-12', '2026-11-14'], horario: HORARIO_MANANA, imagen: '20261112_VelasComestibles_DIVISION_1x1.jpg', fotoReal: '../talleres-nov26-s1/velas.jpg',
        descripcion: 'Parece una vela. Se enciende. Y se come. Tres velas comestibles con mecha comestible y flama controlada. Taller presencial de 4 horas.',
        queAprendes: 'Preparas 3 velas comestibles: base de mantequilla (cremosa y suave), base de chocolate (intensa, para acompañar postres) y de frutos rojos (entre dulzor y acidez). Además aprendes mecha comestible y control de flama, estabilización de la grasa, decoración de cada vela, y conservación y cadena de frío.',
      },
      {
        sede: sedeDivision, clave: 'cheesecake', titulo: 'Cheesecakes Horneados',
        fechas: ['2026-11-13', '2026-11-15'], horario: HORARIO_MANANA, imagen: '20261113_CheesecakesHorneados_DIVISION_1x1.jpg', fotoReal: '../talleres-nov26-s1/cheesecake.jpg',
        descripcion: 'El cheesecake horneado tiene fama de difícil: se agrieta, se hunde o queda arenoso. Aquí aprendes la técnica completa para que salga liso y cremoso cada vez, desde la base de galleta hasta el desmolde. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 3 cheesecakes: New York clásico (denso y cremoso, horneado a baño maría), de zarzamora con compota casera y decoración tipo swirl, y estilo tortuga con base de nuez, caramelo, ganache y nueces. Además aprendes base de galleta firme que no se desmorona, batido sin aire para una textura lisa, horneado a baño maría sin grietas, y enfriado, desmolde y conservación.',
      },
      {
        sede: sedeDivision, clave: 'charcuter', titulo: 'Tablas de Charcutería',
        fechas: ['2026-11-14'], horario: HORARIO_TARDE, imagen: '20261114_TablasDeCharcuteria_DIVISION_1x1.jpg', fotoReal: '../talleres-nov26-s1/charcuteria.jpg',
        descripcion: 'La tabla que se roba la reunión. Aprende a elegir, cortar y acomodar quesos, carnes frías, fruta y crujientes para armar tablas abundantes y bien equilibradas. Taller vespertino de 4 horas, para principiantes.',
        queAprendes: 'Armas tu propia tabla de 15x25 cm con rosas de charcutería, plisados en abanico, geometría en quesos y zonificación estética. Además aprendes maridaje de texturas, elección de quesos y carnes frías, corte de quesos según su textura, y conservación y empaque para llevar.',
      },
      {
        sede: sedeDivision, clave: 'fresas cubiertas', titulo: 'Fresas Cubiertas',
        fechas: ['2026-11-19', '2026-11-21'], horario: HORARIO_MANANA, imagen: '20261119_FresasCubiertas_DIVISION_1x1.jpg', fotoReal: 'fotos/fresas-cubiertas.jpg',
        descripcion: 'Fresas cubiertas que se ven de aparador: limpias, brillantes y en tendencia. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Aprendes a preparar la fresa para que no sude ni se eche a perder, el fundido y manejo de la cobertura, la inmersión limpia sin "pie" ni burbujas, y decoración en tendencia: hilado, doble baño, colorantes liposolubles, matizadores metálicos y toppings crocantes.',
      },
      {
        sede: sedeDivision, clave: 'empanada', titulo: 'Empanadas Argentinas',
        fechas: ['2026-11-20', '2026-11-22'], horario: HORARIO_MANANA, imagen: '20261120_EmpanadasArgentinas_DIVISION_1x1.jpg', fotoReal: 'fotos/empanadas-argentinas.jpg',
        descripcion: 'Empanadas argentinas jugosas, con masa casera y repulgue perfecto. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas rellenos de carne argentina, pollo especiado, jamón y queso, y salsa chimichurri. Además aprendes masa casera para hornear y freír, armado y sellado (repulgue), cocción en horno y fritura, y balance de sabor, jugosidad y conservación.',
      },
      {
        sede: sedeDivision, clave: 'pays', titulo: 'Pays y Tartas',
        fechas: ['2026-11-27', '2026-11-29'], horario: HORARIO_MANANA, imagen: '20261127_PaysYTartas_DIVISION_1x1.jpg', fotoReal: 'fotos/pays-y-tartas.jpg',
        descripcion: 'Pays y tartas de pastelería, con bases que no se encogen ni se humedecen. Taller presencial de 4 horas, para principiantes.',
        queAprendes: 'Preparas 4 postres: pay de queso, pay de nuez, tarta de frutas y tarta de chocolate. Además aprendes 2 masas base (sucrée y sablé), amasado y horneado sin que se encojan, base que no se humedece ni se rompe, y rellenos cremosos, conservación y porcionado.',
      },
      {
        sede: sedeDivision, clave: 'coctel', titulo: 'Coctelería de Barrio',
        fechas: ['2026-11-28'], horario: HORARIO_TARDE, imagen: '20261128_CocteleriaDeBarrio_DIVISION_1x1.jpg', fotoReal: 'fotos/cocteleria-de-barrio.jpg',
        descripcion: 'Los clásicos de la fiesta, desde cero. Taller vespertino de 4 horas. Solo mayores de 18 años.',
        queAprendes: 'Preparas mojito de frutos de temporada, submarinos de ron (4 versiones), michelada clásica y cubana, azulito, pulque de sabores, aguas locas "finas", veneno (petróleo) desde cero, clamatos preparados y bloody mary, y cocteles sorpresa. Además aprendes técnicas básicas de coctelería, combinación de sabores y manejo de hielo y mezclas.',
      },
    ];
    let cambios = 0;
    DEFINICIONES_NOV26_S2A4.forEach((def) => {
      if (!def.sede) return; // sede no encontrada: no crea nada a ciegas
      def.fechas.forEach((fecha) => {
        const encontradas = data.sesionesTaller.filter((s) => s.sedeId === def.sede.id && s.fecha === fecha
          && normalizar(s.titulo).includes(def.clave));
        let sobreviviente = encontradas.find((s) => s.fotoUrl)
          || [...encontradas].sort((a, b) => b.titulo.length - a.titulo.length || a.id - b.id)[0];
        if (!sobreviviente) {
          const mismaFecha = data.sesionesTaller.filter((s) => s.sedeId === def.sede.id && s.fecha === fecha);
          sobreviviente = {
            id: nextId(data.sesionesTaller),
            sedeId: def.sede.id,
            fecha,
            titulo: def.titulo,
            estado: 'disponible',
            horario: def.horario,
            orden: mismaFecha.length,
            slug: slugUnicoSesionTaller(data, def.titulo),
            descripcion: '',
            queAprendes: '',
            fotoUrl: '',
            precioTotal: 0,
            anticipo: 0,
            cupoMaximo: null,
            hojaSheets: `${def.titulo}${esSedeDivision(def.sede.nombre) ? ' div' : ''}`,
          };
          data.sesionesTaller.push(sobreviviente);
          cambios += 1;
        }
        if (sobreviviente.titulo.length < def.titulo.length) { sobreviviente.titulo = def.titulo; cambios += 1; }
        // El horario SI se corrige: los vespertinos (Charcuteria, Cocteleria)
        // llegan del calendario fisico con el horario de la manana.
        if (sobreviviente.horario !== def.horario) { sobreviviente.horario = def.horario; cambios += 1; }
        if (!sobreviviente.fotoUrl) {
          // Foto de producto si ya llego; si no, el arte del anuncio, para
          // que la pagina no salga vacia cuando el anuncio mande gente.
          sobreviviente.fotoUrl = copiarImagen(def.fotoReal || def.imagen);
          cambios += 1;
        } else if (def.fotoReal && sigueSiendoNuestroArte(sobreviviente.fotoUrl, def.imagen)) {
          // Llego la foto de producto y la puesta sigue siendo nuestro arte
          // provisional: se cambia y se borra el arte que quedo suelto.
          const nueva = copiarImagen(def.fotoReal);
          if (nueva) {
            // Se borra el arte que queda suelto. Si falla no importa: en el
            // peor caso queda un archivo huerfano, nunca una pagina rota.
            try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(sobreviviente.fotoUrl))); } catch (e) { /* ya no estaba */ }
            sobreviviente.fotoUrl = nueva;
            cambios += 1;
          }
        }
        if (!sobreviviente.descripcion) { sobreviviente.descripcion = def.descripcion; cambios += 1; }
        if (!sobreviviente.queAprendes) { sobreviviente.queAprendes = def.queAprendes; cambios += 1; }
        if (!sobreviviente.precioTotal) { sobreviviente.precioTotal = 1049; cambios += 1; }
        if (!sobreviviente.anticipo) { sobreviviente.anticipo = 400; cambios += 1; }
        if (sobreviviente.cupoMaximo == null) { sobreviviente.cupoMaximo = 20; cambios += 1; }
        encontradas.filter((s) => s.id !== sobreviviente.id).forEach((dup) => {
          (data.inscripcionesTaller || []).forEach((i) => {
            if (i.sesionTallerId === dup.id) i.sesionTallerId = sobreviviente.id;
          });
          data.sesionesTaller = data.sesionesTaller.filter((s) => s.id !== dup.id);
          cambios += 1;
        });
      });
    });
    // Curso Chocolateria del 23 nov: esta en el sitio y NO en el calendario
    // oficial que Manuel mando el 28 oct. Viene del Excel de Drive, que se
    // sincroniza solo cada 30 min (ver syncCalendarioTalleres) y que por
    // diseño nunca borra, solo agrega: si se borrara de aqui, volveria a
    // aparecer en la siguiente vuelta. Por eso se marca "agotado" en vez de
    // borrarse — asi deja de venderse, la sincronizacion lo ve existir y no
    // lo vuelve a crear, y nadie que se haya inscrito queda apuntado a un
    // taller fantasma. Para quitarlo del todo hay que sacarlo del Excel.
    const sobra = data.sesionesTaller.find((s) => s.fecha === '2026-11-23'
      && normalizar(s.titulo).includes('chocolat'));
    if (sobra && sobra.estado !== 'agotado') { sobra.estado = 'agotado'; cambios += 1; }
    if (cambios) save(data);
    return cambios;
  },

  // Solo lectura: para sacar el link real de cada uno de los 14 (8
  // talleres x fecha) de la campaña de noviembre semana 1, sin adivinar el
  // slug (puede haber sobrevivido el de la sesion creada por el calendario
  // fisico o el de la creada aqui). Mismo criterio sede+fecha+clave que
  // asegurarTalleresNov26S1, pero sin tocar nada.
  getLinksTalleresNov26S1() {
    const data = load();
    const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const sedePorNombre = (nombre) => (data.sedes || []).find((s) => normalizar(s.nombre).includes(nombre));
    const sedeNativitas = sedePorNombre('nativitas');
    const sedeDivision = sedePorNombre('division');
    const DEF = [
      { sede: sedeNativitas, clave: 'cheesecake', titulo: 'Cheesecakes Horneados', fechas: ['2026-11-05', '2026-11-07'] },
      { sede: sedeNativitas, clave: 'chocolat', titulo: 'Chocolatería Básica', fechas: ['2026-11-05', '2026-11-07'] },
      { sede: sedeNativitas, clave: 'vela', titulo: 'Velas Comestibles', fechas: ['2026-11-06', '2026-11-08'] },
      { sede: sedeNativitas, clave: 'agua', titulo: 'Aguas Michoacanas', fechas: ['2026-11-06', '2026-11-08'] },
      { sede: sedeNativitas, clave: 'charcuter', titulo: 'Tablas de Charcutería', fechas: ['2026-11-07'] },
      { sede: sedeNativitas, clave: 'carnita', titulo: 'Carnitas', fechas: ['2026-11-08'] },
      { sede: sedeDivision, clave: 'galleta', titulo: 'Galletas NY', fechas: ['2026-11-05', '2026-11-07'] },
      { sede: sedeDivision, clave: 'tiramis', titulo: 'Tiramisú Douyin', fechas: ['2026-11-06', '2026-11-08'] },
    ];
    const resultado = [];
    DEF.forEach((def) => {
      if (!def.sede) return;
      def.fechas.forEach((fecha) => {
        const encontradas = data.sesionesTaller.filter((s) => s.sedeId === def.sede.id && s.fecha === fecha
          && normalizar(s.titulo).includes(def.clave));
        const sesion = encontradas.find((s) => s.fotoUrl) || encontradas[0] || null;
        resultado.push({
          taller: def.titulo,
          sede: def.sede.nombre,
          fecha,
          slug: sesion ? sesion.slug : null,
          tieneFoto: !!(sesion && sesion.fotoUrl),
          otrasEnElMismoSlot: encontradas.length > 1 ? encontradas.length - 1 : 0,
        });
      });
    });
    return resultado;
  },

  // Pone el mismo precio/anticipo/cupo a TODAS las sesiones del calendario
  // de un jalon (a peticion del dueño del sitio: todos los talleres cuestan
  // lo mismo y tienen el mismo cupo maximo) — util para corregir de golpe
  // las que se crearon sin precio (ej. capturadas a mano antes de que
  // existiera el campo), que sin precio mandan al cliente a WhatsApp en vez
  // de dejarlo comprar en la pagina (ver irAlTaller en
  // public/calendario.html). Sobrescribe tambien las que ya tenian un valor
  // distinto, a proposito. cupoMaximo es opcional (si no se manda, no se
  // toca ese campo) para no obligar a pasar los tres valores siempre.
  fijarPrecioYAnticipoTodasLasSesiones({ precioTotal, anticipo, cupoMaximo }) {
    const data = load();
    let actualizadas = 0;
    data.sesionesTaller.forEach((s) => {
      s.precioTotal = Number(precioTotal) || 0;
      s.anticipo = Number(anticipo) || 0;
      if (cupoMaximo !== undefined && cupoMaximo !== '' && cupoMaximo !== null) {
        s.cupoMaximo = Number(cupoMaximo) || 0;
      }
      actualizadas += 1;
    });
    save(data);
    return { actualizadas };
  },

  // Fija a mano el nombre real de la pestaña de Sheets para TODAS las
  // sesiones de un taller+sede (presente y futuro) de un jalon — para
  // cuando el nombre que el sistema calcularia (titulo + " div") no
  // coincide con como el equipo nombro la pestaña de verdad (ver
  // GET /admin/api/sesiones-taller/verificar-pestanas).
  fijarHojaSheetsPorTituloYSede(titulo, sedeId, hojaSheets) {
    const data = load();
    let actualizadas = 0;
    data.sesionesTaller.forEach((s) => {
      if (s.titulo === titulo && s.sedeId === Number(sedeId)) {
        s.hojaSheets = String(hojaSheets || '').trim();
        actualizadas += 1;
      }
    });
    save(data);
    return { actualizadas };
  },

  // ---- Inscripciones a talleres (formulario publico) ----
  // Ligadas siempre a una sesion real del calendario (sesionTallerId): asi
  // taller/fecha/sede/horario nunca los escribe la persona a mano (se toman
  // del calendario que ya administra Endulcora), sin variaciones de
  // mayusculas/minusculas ni fechas inventadas. Alimenta tanto el control
  // interno (quien pago que) como la base de datos general de Levent (solo
  // contacto e interes — nunca el anticipo ni el horario, eso se filtra en
  // leventSync.js).
  getInscripcionesTaller() {
    return [...load().inscripcionesTaller].sort((a, b) => b.id - a.id);
  },
  // Lo que ve el equipo (lista de inscritos en /admin, su Excel y el portal
  // de Lex): solo quien termino el flujo de venta. Las compras en linea que
  // se quedaron sin pagar siguen guardadas (apartan cupo un rato y sirven
  // para recuperar pagos), pero no aparecen como inscritos.
  getInscripcionesTallerConfirmadas() {
    return this.getInscripcionesTaller().filter((i) => !(i.comoSeEntero === 'Pago en línea (endulcora.com)' && i.estadoPago !== 'pagado'));
  },
  // Marcas de los correos y la reseña de una inscripcion (correo 11 del
  // plan de ventas, ver src/correosTaller.js). Solo estos campos.
  // Casilla «Capturado por Lex» del admin: marca (o desmarca) que la
  // inscripcion ya se paso al sistema de Lex, con fecha y hora.
  marcarCapturadoInscripcionTaller(id, capturado) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.capturadoLex = !!capturado;
    item.capturadoLexEn = capturado ? new Date().toISOString() : null;
    save(data);
    return item;
  },
  marcarInscripcionTaller(id, patch) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    ['graciasEnviado', 'resenaToken', 'resenaDejada'].forEach((k) => { if (k in patch) item[k] = patch[k]; });
    save(data);
    return item;
  },
  // El folio del comprobante de anticipo solo se usa en una inscripcion
  // (un grupo comparte el suyo en un solo envio). Se compara sin espacios,
  // guiones ni mayusculas.
  folioAnticipoUsado(folio) {
    const n = (f) => String(f || '').replace(/[^0-9a-z]/gi, '').toLowerCase();
    const buscado = n(folio);
    if (!buscado) return false;
    return load().inscripcionesTaller.some((i) => n(i.folioAnticipo) === buscado);
  },
  getInscripcionTaller(id) {
    return load().inscripcionesTaller.find((i) => i.id === Number(id)) || null;
  },
  addInscripcionTaller({
    nombre, whatsapp, correo, sesionTallerId, taller, fecha, sede, horario, montoAnticipo, folioAnticipo,
    comoSeEntero, preferencias, cumpleDia, cumpleMes, esDeMexico, estado, pais,
    esPrimeraVez, recibioPromocion, aceptaPromociones, aceptaAvisoPrivacidad,
    fbp, fbc, gclid, gbraid, wbraid,
    personasAnticipo, montoTotalAnticipo, anticipoPagadoPor,
  }) {
    const data = load();
    const item = {
      id: nextId(data.inscripcionesTaller),
      nombre: String(nombre || '').trim(),
      whatsapp: String(whatsapp || '').trim(),
      correo: String(correo || '').trim().toLowerCase(),
      sesionTallerId: Number(sesionTallerId) || null,
      // Copia del calendario al momento de inscribirse: aunque la sesion se
      // edite o se borre despues, el registro conserva lo que era cierto
      // cuando esta persona se inscribio.
      taller: String(taller || '').trim(),
      fecha: String(fecha || '').trim(),
      sede: String(sede || '').trim(),
      horario: String(horario || '').trim(),
      montoAnticipo: String(montoAnticipo || '').trim(),
      folioAnticipo: String(folioAnticipo || '').trim(),
      // Anticipo de grupo: una persona paga por varias; cada inscrito queda
      // con su parte (montoAnticipo) y aqui se guarda el total y quien pago.
      personasAnticipo: Number(personasAnticipo) || 1,
      montoTotalAnticipo: String(montoTotalAnticipo || montoAnticipo || '').trim(),
      anticipoPagadoPor: String(anticipoPagadoPor || '').trim(),
      comoSeEntero: String(comoSeEntero || '').trim(),
      preferencias: String(preferencias || '').trim().slice(0, 500),
      cumpleDia: Number(cumpleDia) || null,
      cumpleMes: Number(cumpleMes) || null,
      // De donde es quien se inscribe, para poder dirigir campañas por zona
      // (ver etiquetasZona, que alimenta la lista de campañas de correo).
      esDeMexico: !!esDeMexico,
      estado: esDeMexico && ESTADOS_MEXICO.includes(estado) ? estado : '',
      pais: !esDeMexico ? String(pais || '').trim().slice(0, 80) : '',
      esPrimeraVez: !!esPrimeraVez,
      // 'si' / 'no' / '' (registros de antes de que existiera la pregunta).
      recibioPromocion: ['si', 'no'].includes(recibioPromocion) ? recibioPromocion : '',
      aceptaPromociones: !!aceptaPromociones,
      aceptaAvisoPrivacidad: !!aceptaAvisoPrivacidad,
      // De donde llego, igual que en los pedidos: los ids de clic que trae su
      // navegador. "comoSeEntero" es lo que la persona dice; esto es lo que
      // de verdad paso. Ver src/origenTrafico.js.
      fbp: fbp || null,
      fbc: fbc || null,
      gclid: gclid || null,
      gbraid: gbraid || null,
      wbraid: wbraid || null,
      // Control real del pago (Fase 1 del cobro de talleres): por ahora
      // toda inscripcion nueva entra "pendiente" sin monto, hasta que el
      // flujo de pago de la Fase 2/3 (o el admin a mano, mientras tanto) la
      // actualice. tipoPago: '' | 'anticipo' | 'completo'.
      tipoPago: '',
      montoPagado: 0,
      saldo: null,
      estadoPago: 'pendiente',
      pagoId: '',
      vencePendienteEn: null,
      // Como se cobro de verdad (Efectivo, Transferencia, TDD, Promoción...)
      // — vacio significa "en linea por Mercado Pago" (lo unico que puede
      // dejarlo vacio es el checkout del sitio; un registro manual en
      // /admin siempre trae algo aqui).
      formaPago: '',
      // Ventas extra (portal de Lex, Fase 2): materiales, ebooks y
      // membresia que se le venden a este inscrito ademas de su taller.
      ventasExtra: [],
      // Asistencia y recetario (portal de Lex, Fase 3).
      asistio: false,
      recetarioEnviado: false,
      reconocimientoEnviado: false,
      reconocimientoFolio: null,
      // Fase 4 (correos automaticos + Google Sheets): cada bandera se marca
      // una sola vez, para no mandar el mismo recordatorio dos veces ni
      // duplicar la fila en "Inscritos 2026" si el servidor se reinicia.
      recordatorio2diasEnviado: false,
      recordatorioMismoDiaEnviado: false,
      sheetsSincronizado: false,
      createdAt: new Date().toISOString(),
    };
    data.inscripcionesTaller.push(item);
    // Si acepto promociones, tambien alimenta la lista de campañas de
    // correo masivo, para que este registro sirva para algo mas que
    // quedarse guardado sin usarse.
    if (item.aceptaPromociones) {
      upsertContactoCampana(data, {
        email: item.correo,
        nombre: item.nombre,
        telefono: item.whatsapp,
        etiquetas: etiquetasZona(item),
      });
    }
    save(data);
    return item;
  },
  deleteInscripcionTaller(id) {
    const data = load();
    data.inscripcionesTaller = data.inscripcionesTaller.filter((i) => i.id !== Number(id));
    save(data);
  },
  // Marca a mano el estado del pago de una inscripcion. Mientras no exista
  // el cobro automatico por Mercado Pago (Fase 3), es como el admin
  // registra que alguien ya pago su anticipo o el total por WhatsApp.
  // Descuento de miembro (Club Endulcora): cuantos talleres con precio de
  // miembro lleva un usuario en el mes (YYYY-MM) de la fecha del taller.
  usosDescuentoMiembro(userId, mes) {
    const data = load();
    return (data.inscripcionesTaller || []).filter((i) => i.usuarioId === Number(userId)
      && String(i.fecha || '').slice(0, 7) === mes && inscripcionCuentaDescuento(i)).length;
  },
  marcarDescuentoMiembroInscripcion(id, { usuarioId, precioMiembro }) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.usuarioId = Number(usuarioId);
    item.precioMiembro = Number(precioMiembro) || 0;
    save(data);
    return item;
  },
  // Lista para /admin: quien uso su descuento de miembro y en que taller.
  getDescuentosMiembro() {
    const data = load();
    const usuarios = new Map((data.users || []).map((u) => [u.id, u]));
    return (data.inscripcionesTaller || [])
      .filter((i) => Number(i.precioMiembro) > 0)
      .map((i) => {
        const u = usuarios.get(i.usuarioId);
        return {
          id: i.id, nombre: i.nombre, correo: i.correo || (u && u.email) || '', whatsapp: i.whatsapp,
          taller: i.taller, fecha: i.fecha, sede: i.sede, mes: String(i.fecha || '').slice(0, 7),
          precioMiembro: i.precioMiembro, montoPagado: i.montoPagado, saldo: i.saldo,
          estadoPago: i.estadoPago, cuenta: inscripcionCuentaDescuento(i),
        };
      })
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  },
  precioTotalDeInscripcion,
  actualizarPagoInscripcionTaller(id, { tipoPago, montoPagado, estadoPago, pagoId, vencePendienteEn, formaPago }) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    if (typeof tipoPago === 'string') item.tipoPago = tipoPago;
    if (montoPagado !== undefined) item.montoPagado = Number(montoPagado) || 0;
    if (typeof estadoPago === 'string') item.estadoPago = estadoPago;
    if (typeof pagoId === 'string') item.pagoId = pagoId;
    if (vencePendienteEn !== undefined) item.vencePendienteEn = vencePendienteEn;
    if (typeof formaPago === 'string') item.formaPago = formaPago;
    const sesion = data.sesionesTaller.find((s) => s.id === item.sesionTallerId);
    const total = precioTotalDeInscripcion(item, sesion);
    item.saldo = total ? Math.max(0, total - item.montoPagado) : null;
    save(data);
    return item;
  },
  // Venta extra (portal de Lex): materiales, ebooks o membresia que se le
  // venden a un inscrito ademas de su taller, en un solo ticket con su
  // propia forma de pago. No toca el pago del taller (montoPagado/saldo).
  agregarVentaExtraInscripcion(id, { items, formaPago }) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    const lineas = (Array.isArray(items) ? items : [])
      .map((it) => ({
        concepto: String(it.concepto || '').trim(),
        precioUnitario: Math.max(0, Number(it.precioUnitario) || 0),
        cantidad: Math.max(1, Math.round(Number(it.cantidad) || 1)),
        // Si viene del selector de ebooks (no de un articulo libre o del
        // catalogo de materiales), liga la linea al producto real para
        // poder mandarle sus archivos por correo despues de guardar.
        productoId: it.productoId ? Number(it.productoId) : null,
      }))
      .filter((l) => l.concepto);
    if (!lineas.length) return null;
    if (!Array.isArray(item.ventasExtra)) item.ventasExtra = [];
    const venta = {
      id: nextId(item.ventasExtra),
      items: lineas,
      total: lineas.reduce((suma, l) => suma + l.precioUnitario * l.cantidad, 0),
      formaPago: String(formaPago || '').trim(),
      fecha: new Date().toISOString(),
    };
    item.ventasExtra.push(venta);
    save(data);
    return item;
  },
  borrarVentaExtraInscripcion(id, ventaId) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.ventasExtra = (item.ventasExtra || []).filter((v) => v.id !== Number(ventaId));
    save(data);
    return item;
  },
  // Marca o quita la asistencia de un inscrito (portal de Lex). No manda
  // el recetario por si sola -- eso lo decide la ruta, que es quien tiene
  // acceso al correo (src/email.js); aqui solo se guarda el estado.
  marcarAsistenciaInscripcionTaller(id, asistio) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.asistio = !!asistio;
    save(data);
    return item;
  },
  marcarRecetarioEnviado(id) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.recetarioEnviado = true;
    save(data);
    return item;
  },
  marcarReconocimientoEnviado(id, folio) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.reconocimientoEnviado = true;
    item.reconocimientoFolio = folio || null;
    save(data);
    return item;
  },
  // ---- Recetarios por taller (portal de Lex, Fase 3) ----
  // Uno por titulo de taller (no por fecha): se sube una vez y sirve para
  // todas las sesiones futuras de ese mismo taller, sin volver a subirlo.
  getRecetarioTaller(titulo) {
    const clave = String(titulo || '').trim().toLowerCase();
    if (!clave) return null;
    return load().recetariosTaller.find((r) => r.titulo === clave) || null;
  },
  getRecetariosTaller() {
    return load().recetariosTaller;
  },
  guardarRecetarioTaller(titulo, { archivo, archivoNombre }) {
    const data = load();
    const clave = String(titulo || '').trim().toLowerCase();
    if (!clave) return null;
    let item = data.recetariosTaller.find((r) => r.titulo === clave);
    if (!item) {
      item = { titulo: clave, archivo: '', archivoNombre: '' };
      data.recetariosTaller.push(item);
    }
    item.archivo = archivo;
    item.archivoNombre = archivoNombre || '';
    item.actualizadoEn = new Date().toISOString();
    save(data);
    return item;
  },
  // Desglose de insumos por receta/componente del taller (Calculadora de
  // insumos del admin): mismo registro "uno por titulo" de arriba, pero con
  // las cantidades base que trae cada recetario, para sacar cuanto comprar
  // segun los inscritos reales. Es un campo aparte del PDF que sube Lex —
  // guardar uno no borra el otro.
  guardarInsumosRecetarioTaller(titulo, secciones) {
    const data = load();
    const clave = String(titulo || '').trim().toLowerCase();
    if (!clave) return null;
    let item = data.recetariosTaller.find((r) => r.titulo === clave);
    if (!item) {
      item = { titulo: clave, archivo: '', archivoNombre: '' };
      data.recetariosTaller.push(item);
    }
    item.insumosSecciones = Array.isArray(secciones)
      ? secciones.map((s) => ({
          nombre: String((s && s.nombre) || '').trim(),
          rendimiento: Number(s && s.rendimiento) || 2,
          items: Array.isArray(s && s.items)
            ? s.items
                .map((it) => ({
                  cantidad: Number(it && it.cantidad) || 0,
                  unidad: String((it && it.unidad) || '').trim(),
                  insumo: String((it && it.insumo) || '').trim(),
                }))
                .filter((it) => it.insumo)
            : [],
        })).filter((s) => s.items.length)
      : [];
    item.insumosActualizadoEn = new Date().toISOString();
    save(data);
    return item;
  },
  // Inscripciones ya pagadas, con taller en la fecha exacta buscada, a las
  // que todavia no se les manda ESE recordatorio (2 dias antes o el mismo
  // dia). Solo a quien ya pago: no tiene sentido recordarle el taller a
  // alguien que todavia no asegura su lugar.
  getInscripcionesTallerParaRecordatorio(campoBandera, fechaISO) {
    const data = load();
    // Nunca recordar un taller cuya sesión se canceló.
    const canceladas = new Set((data.sesionesTaller || []).filter((s) => s.cancelado).map((s) => s.id));
    return data.inscripcionesTaller.filter(
      (i) => i.estadoPago === 'pagado' && i.fecha === fechaISO && !i[campoBandera] && !canceladas.has(i.sesionTallerId)
    );
  },
  marcarRecordatorioTallerEnviado(id, campoBandera) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item[campoBandera] = true;
    save(data);
    return item;
  },
  // Inscripciones (pagadas o no) que todavia no se escriben en el Google
  // Sheet "Inscritos 2026" (ver src/googleSheets.js) — TODO registro entra
  // aqui, no solo los ya pagados: asi Lex puede ver en la hoja a todo el
  // que se registro, igual que antes cuando ella lo capturaba a mano, y
  // comparar contra el estado real del pago segun la columna DEBE. Tambien
  // sirve para reintentar las que fallaron mientras no habia credenciales
  // configuradas.
  getInscripcionesTallerSinSincronizar() {
    const data = load();
    return data.inscripcionesTaller.filter((i) => !i.sheetsSincronizado);
  },
  marcarInscripcionTallerSincronizada(id) {
    const data = load();
    const item = data.inscripcionesTaller.find((i) => i.id === Number(id));
    if (!item) return null;
    item.sheetsSincronizado = true;
    save(data);
    return item;
  },

  // ---- Registro corto para el QR de captura (multistream, StreamYard) ----
  // Formulario minimo pensado para escanearse desde un celular a la mitad
  // de un live: nombre, contacto, y que marca del grupo le interesa. Se
  // suma a la base de datos general de Levent igual que los demas
  // contactos — la idea es alimentar el directorio compartido de Crenef,
  // Instituto Justo, Levent, Endulcora y lo que venga despues.
  getRegistrosQr() {
    return [...load().registrosQr].sort((a, b) => b.id - a.id);
  },
  // ---- Perfil de cliente 360 (dic 2026): preguntas opcionales de los
  // formularios (alcaldia, para que cocina, cumpleanos) y origen (utm),
  // guardadas por correo en data.perfilesClientes. Ver getFichaCliente.
  guardarPerfilCliente({ correo, alcaldia, motivo, cumpleDia, cumpleMes, origen, formulario }) {
    const email = String(correo || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return null;
    const data = load();
    if (!data.perfilesClientes || typeof data.perfilesClientes !== 'object') data.perfilesClientes = {};
    const p = data.perfilesClientes[email] || { creadoEn: new Date().toISOString(), formularios: [] };
    const txt = (v, n) => String(v || '').trim().slice(0, n);
    if (txt(alcaldia, 80)) p.alcaldia = txt(alcaldia, 80);
    if (['gusto', 'vender', 'negocio'].includes(motivo)) p.motivo = motivo;
    const d = Number(cumpleDia); const m = Number(cumpleMes);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) { p.cumpleDia = d; p.cumpleMes = m; }
    if (origen && typeof origen === 'object') {
      const o = {};
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref', 'landing'].forEach((k) => { if (origen[k]) o[k] = txt(origen[k], 120); });
      if (origen.fbclid) o.fbclid = true;
      if (Object.keys(o).length && !p.primerOrigen) p.primerOrigen = o;
      if (Object.keys(o).length) p.ultimoOrigen = o;
    }
    const f = txt(formulario, 40);
    if (f && !p.formularios.includes(f)) p.formularios.push(f);
    p.actualizadoEn = new Date().toISOString();
    data.perfilesClientes[email] = p;
    save(data);
    return p;
  },
  // ---- Encuesta del emprendedor (/encuesta, dic 2026) ----
  // Valida la herramienta de costos (membresia plus), pregunta que talleres
  // buscan y completa la ficha 360. Regalo: 1 eBook por correo, como pedido
  // de $0 aprobado (regaloEncuesta) que se descarga en /api/pedidos/:id/ebooks.
  guardarEncuestaEmprendedor({ correo, nombre, whatsapp, encuesta, perfil, aceptaPromociones, ebookId, origen, utm }) {
    const email = String(correo || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return { error: 'Escribe tu correo: ahí te mandamos tu eBook.' };
    const txt = (v, n) => String(v || '').trim().slice(0, n);
    const lista = (v, n) => (Array.isArray(v) ? v.map((x) => txt(x, 60)).filter(Boolean).slice(0, n) : []);
    const e = encuesta || {};
    const respuesta = {
      negocio: txt(e.negocio, 30), tipoNegocio: txt(e.tipoNegocio, 120), comoCalcula: txt(e.comoCalcula, 30),
      dificultades: lista(e.dificultades, 8), pagaria: txt(e.pagaria, 30), talleres: lista(e.talleres, 12),
      tallerOtro: txt(e.tallerOtro, 160), horarios: lista(e.horarios, 8), edad: txt(e.edad, 10), comoNosConocio: txt(e.comoNosConocio, 40),
      recetaDeseada: txt(e.recetaDeseada, 160), frenos: lista(e.frenos, 5), frenoOtro: txt(e.frenoOtro, 120),
      fecha: new Date().toISOString(),
    };
    // Origen del link (utm_source/medium/campaign) para medir qué mensaje trae registros.
    const u = utm && typeof utm === 'object' ? utm : {};
    const limpia = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    if (u.source || u.medium || u.campaign) respuesta.utm = { source: limpia(u.source), medium: limpia(u.medium), campaign: limpia(u.campaign) };
    const pf = perfil || {};
    const motivo = respuesta.negocio === 'tengo' ? 'negocio' : respuesta.negocio === 'quiero' ? 'vender' : respuesta.negocio === 'gusto' ? 'gusto' : '';
    this.guardarPerfilCliente({ correo: email, alcaldia: pf.alcaldia, motivo, cumpleDia: pf.cumpleDia, cumpleMes: pf.cumpleMes, origen, formulario: 'encuesta-emprendedor' });
    const data = load();
    const p = data.perfilesClientes[email];
    p.encuesta = respuesta;
    if (!p.revistaToken) p.revistaToken = crypto.randomBytes(18).toString('hex');
    if (txt(nombre, 80)) p.nombre = txt(nombre, 80);
    const tel = String(whatsapp || '').replace(/\D/g, '').slice(-10);
    if (tel.length === 10) p.telefono = tel;
    if (aceptaPromociones) upsertContactoCampana(data, { email, nombre: txt(nombre, 80), telefono: tel, etiquetas: ['encuesta-emprendedor'] });
    save(data);
    // Regalo: uno por correo.
    let regalo = data.orders.find((o) => o.regaloEncuesta && String(o.email).toLowerCase() === email) || null;
    if (!regalo && ebookId) {
      const prod = data.products.find((x) => x.id === Number(ebookId));
      if (prod) {
        const o = this.addOrder({ items: [{ tipo: 'producto', itemId: prod.id, titulo: prod.titulo, precio: 0, cantidad: 1 }], total: 0, email, telefono: tel || null, viewToken: crypto.randomBytes(24).toString('hex') });
        regalo = this.updateOrder(o.id, { estado: 'aprobado', regaloEncuesta: true, descargaToken: crypto.randomBytes(24).toString('hex') });
      }
    }
    return { ok: true, revistaToken: data.perfilesClientes[email].revistaToken, regalo: regalo ? { id: regalo.id, token: regalo.descargaToken, titulo: (regalo.items[0] || {}).titulo } : null };
  },
  // ---- Revista gratis desde el blog (dic 2026) ----
  // Quien se registra en una entrada queda en la base (contactosCampana con
  // etiquetas revista-blog y blog:<slug>) y en su ficha 360 se guarda de que
  // entrada llego (perfilesClientes[correo].blogOrigenes). La descarga usa el
  // mismo revistaToken que la encuesta (/encuesta/revista/:token).
  registrarRevistaBlog({ nombre, whatsapp, correo, entrada, origen }) {
    const email = String(correo || '').trim().toLowerCase();
    const txt = (v, n) => String(v || '').trim().slice(0, n);
    const slugEntrada = txt(entrada, 90).replace(/[^a-z0-9-]/g, '');
    this.guardarPerfilCliente({ correo: email, origen, formulario: 'revista-blog' });
    const data = load();
    const p = data.perfilesClientes[email];
    if (!p) return { error: 'Escribe un correo válido.' };
    if (!p.revistaToken) p.revistaToken = crypto.randomBytes(18).toString('hex');
    if (txt(nombre, 80)) p.nombre = txt(nombre, 80);
    const tel = String(whatsapp || '').replace(/\D/g, '').slice(-10);
    if (tel.length === 10) p.telefono = tel;
    if (!Array.isArray(p.blogOrigenes)) p.blogOrigenes = [];
    if (slugEntrada) {
      p.blogOrigenes.push({ entrada: slugEntrada, fecha: new Date().toISOString() });
      p.blogOrigenes = p.blogOrigenes.slice(-30);
      if (!p.primerBlog) p.primerBlog = slugEntrada;
      const post = data.blogPosts.find((x) => x.slug === slugEntrada);
      if (post) { post.stats = post.stats || {}; post.stats.registros = (post.stats.registros || 0) + 1; }
    }
    upsertContactoCampana(data, { email, nombre: txt(nombre, 80), telefono: tel, etiquetas: ['revista-blog', ...(slugEntrada ? [`blog:${slugEntrada}`] : [])] });
    save(data);
    return { ok: true, revistaToken: p.revistaToken };
  },
  // Contador por entrada: vistas y clics a cada punto de venta.
  contarBlog(slug, tipo, origen) {
    const data = load();
    const post = data.blogPosts.find((x) => x.slug === slug);
    if (!post) return;
    post.stats = post.stats || {};
    const k = ['vista', 'taller', 'ebook', 'membresia'].includes(tipo) ? tipo : null;
    if (!k) return;
    post.stats[k] = (post.stats[k] || 0) + 1;
    sumarDiaBlog(post, 'statsDia', k);
    if (k === 'vista') sumarDiaBlog(post, 'origenDia', origen || 'directo');
    save(data);
  },
  // Reacciones de lectores (sin cuenta). delta = 1 suma, -1 quita.
  reaccionarBlog(slug, r, delta) {
    if (!REACCIONES_BLOG.includes(r)) return null;
    const data = load();
    const post = data.blogPosts.find((x) => x.slug === slug);
    if (!post) return null;
    post.reacciones = post.reacciones || {};
    post.reacciones[r] = Math.max(0, (post.reacciones[r] || 0) + (delta < 0 ? -1 : 1));
    sumarDiaBlog(post, 'reaccionesDia', r, delta < 0 ? -1 : 1);
    save(data);
    return post.reacciones;
  },
  marcarEncuestaCorreo(correo) {
    const data = load();
    const p = (data.perfilesClientes || {})[String(correo || '').trim().toLowerCase()];
    if (p) { p.encuestaCorreoEnviado = new Date().toISOString(); save(data); }
  },
  tokenRevistaValido(token) {
    const t = String(token || '');
    return t.length >= 20 && Object.values(load().perfilesClientes || {}).some((p) => p.revistaToken === t);
  },
  getEncuestasEmprendedor() {
    const data = load();
    return Object.entries(data.perfilesClientes || {}).filter(([, p]) => p.encuesta)
      .map(([email, p]) => ({ email, nombre: p.nombre || '', telefono: p.telefono || '', alcaldia: p.alcaldia || '', cumple: p.cumpleMes ? `${p.cumpleDia}/${p.cumpleMes}` : '', ...p.encuesta }))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  },
  // Ficha 360: junta en una sola vista todo lo que la persona ha hecho.
  getFichaCliente(correo) {
    const email = String(correo || '').trim().toLowerCase();
    if (!email) return null;
    const data = load();
    const eq = (v) => String(v || '').trim().toLowerCase() === email;
    const contacto = (data.contactosCampana || []).find((c) => eq(c.email)) || null;
    const pedidos = (data.orders || []).filter((o) => eq(o.email)).map((o) => ({ id: o.id, estado: o.estado, total: o.total, items: (o.items || []).map((i) => i.title || i.nombre || i.slug || i.id), origen: require('./origenTrafico').origenDe(o).etiqueta, fecha: o.createdAt }));
    const talleres = (data.inscripcionesTaller || []).filter((i) => eq(i.correo)).map((i) => ({ id: i.id, taller: i.taller, fecha: i.fecha, sede: i.sede, estadoPago: i.estadoPago, montoPagado: i.montoPagado, asistio: i.asistio, comoSeEntero: i.comoSeEntero, origen: require('./origenTrafico').origenDe(i).etiqueta, alta: i.createdAt }));
    const membresia = (data.membresiaPagos || []).filter((m) => eq(m.email)).map((m) => ({ fecha: m.createdAt, monto: m.monto || m.amount || null, estado: m.estado || m.status || null }));
    const clasesGratis = [...(data.registrosClaseGratis || []), ...(data.registrosVideoEnVivo || [])].filter((r) => eq(r.correo)).map((r) => ({ fecha: r.fecha, interesTemas: r.interesTemas, estado: r.estado, alta: r.createdAt }));
    let perfil = (data.perfilesClientes || {})[email] || null;
    // Cruce por telefono: quien uso otro correo al inscribirse o comprar.
    const tel10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
    const telCliente = tel10((perfil && perfil.telefono) || (contacto && contacto.telefono));
    if (telCliente.length === 10) {
      (data.inscripcionesTaller || []).filter((i) => !eq(i.correo) && tel10(i.whatsapp || i.telefono) === telCliente).forEach((i) => {
        talleres.push({ id: i.id, taller: i.taller, fecha: i.fecha, sede: i.sede, estadoPago: i.estadoPago, montoPagado: i.montoPagado, asistio: i.asistio, comoSeEntero: i.comoSeEntero, origen: require('./origenTrafico').origenDe(i).etiqueta, alta: i.createdAt, porTelefono: true, correoUsado: i.correo });
      });
      (data.orders || []).filter((o) => !eq(o.email) && tel10(o.telefono) === telCliente).forEach((o) => {
        pedidos.push({ id: o.id, estado: o.estado, total: o.total, items: (o.items || []).map((x) => x.title || x.nombre || x.slug || x.id), origen: require('./origenTrafico').origenDe(o).etiqueta, fecha: o.createdAt, porTelefono: true, correoUsado: o.email });
      });
    }
    const ins = (data.inscripcionesTaller || []).find((i) => eq(i.correo) && i.cumpleMes);
    if (ins && !(perfil && perfil.cumpleMes)) perfil = { ...(perfil || {}), cumpleDia: ins.cumpleDia, cumpleMes: ins.cumpleMes };
    const aprobado = (e) => ['aprobado', 'pagado', 'approved'].includes(String(e || '').toLowerCase());
    const gastado = pedidos.filter((p) => aprobado(p.estado)).reduce((s, p) => s + (Number(p.total) || 0), 0)
      + talleres.reduce((s, t) => s + (Number(t.montoPagado) || 0), 0)
      + membresia.reduce((s, m) => s + (Number(m.monto) || 0), 0);
    return { email, contacto, perfil, resumen: { gastado, compras: pedidos.filter((p) => aprobado(p.estado)).length, talleres: talleres.length, clasesGratis: clasesGratis.length, mesesMembresia: membresia.length }, pedidos, talleres, membresia, clasesGratis };
  },
  // Listas segmentadas para la ficha 360: junta todos los correos conocidos
  // (contactos de campanas + inscritos + pedidos + perfiles) y filtra.
  getClientes360({ q, motivo, alcaldia, cumple, compro, limite, filtroCorreo, negocio, taller, horario, sede, encuesta } = {}) {
    const data = load();
    const por = new Map();
    const tomar = (correo, nombre, tel) => {
      const e = String(correo || '').trim().toLowerCase();
      if (!e || !e.includes('@')) return null;
      if (!por.has(e)) por.set(e, { email: e, nombre: '', telefono: '', gastado: 0, compras: 0, talleres: 0, perfil: null, alta: null });
      const c = por.get(e);
      if (nombre && !c.nombre) c.nombre = String(nombre).trim();
      if (tel && !c.telefono) c.telefono = String(tel).trim();
      return c;
    };
    (data.contactosCampana || []).forEach((k) => { const c = tomar(k.email, k.nombre, k.telefono); if (c) c.alta = k.createdAt; });
    (data.inscripcionesTaller || []).forEach((i) => {
      const c = tomar(i.correo, i.nombre, i.whatsapp || i.telefono); if (!c) return;
      c.talleres += 1; c.gastado += Number(i.montoPagado) || 0;
      if (i.cumpleMes && !c.cumpleMes) { c.cumpleDia = i.cumpleDia; c.cumpleMes = i.cumpleMes; }
    });
    (data.orders || []).forEach((o) => {
      if (o.estado !== 'aprobado') return;
      const c = tomar(o.email, '', o.telefono); if (!c) return;
      c.compras += 1; c.gastado += Number(o.total) || 0;
    });
    (data.membresiaPagos || []).forEach((m) => {
      if (m.estado && m.estado !== 'aprobado') return;
      const c = tomar(m.email, m.nombre); if (c) c.gastado += Number(m.monto) || 0;
    });
    Object.entries(data.perfilesClientes || {}).forEach(([e, p]) => {
      const c = tomar(e, p.nombre, p.telefono); if (!c) return;
      c.perfil = p;
      if (p.cumpleMes) { c.cumpleDia = p.cumpleDia; c.cumpleMes = p.cumpleMes; }
    });
    const hoy = new Date(Date.now() - 6 * 3600 * 1000);
    const enDias = (d, m, dias) => {
      if (!d || !m) return false;
      for (let k = 0; k < dias; k += 1) {
        const f = new Date(hoy.getTime() + k * 86400000);
        if (f.getUTCDate() === Number(d) && f.getUTCMonth() + 1 === Number(m)) return true;
      }
      return false;
    };
    const txt = String(q || '').trim().toLowerCase();
    const alc = String(alcaldia || '').trim().toLowerCase();
    let lista = [...por.values()].filter((c) => {
      if (txt && !(`${c.email} ${c.nombre} ${c.telefono}`.toLowerCase().includes(txt))) return false;
      if (motivo && !(c.perfil && c.perfil.motivo === motivo)) return false;
      if (alc === 'cdmx') {
        const t = String(c.telefono).replace(/\D/g, '').slice(-10);
        const esCdmx = /^5[56]/.test(t) || (c.perfil && ALCALDIAS_CDMX.includes(c.perfil.alcaldia));
        if (!esCdmx) return false;
      } else if (alc && !(c.perfil && String(c.perfil.alcaldia || '').toLowerCase().includes(alc))) return false;
      if (cumple === 'semana' && !enDias(c.cumpleDia, c.cumpleMes, 7)) return false;
      if (cumple === 'mes' && Number(c.cumpleMes) !== hoy.getUTCMonth() + 1) return false;
      if (compro === 'si' && !c.gastado) return false;
      if (compro === 'no' && c.gastado) return false;
      if (filtroCorreo && !filtroCorreo(c.email)) return false;
      const en = c.perfil && c.perfil.encuesta;
      if (encuesta === 'si' && !en) return false;
      if (encuesta === 'no' && en) return false;
      if (negocio && !(en && en.negocio === negocio)) return false;
      if (taller && !(en && (en.talleres || []).includes(taller))) return false;
      if (horario && !(en && (en.horarios || []).includes(horario))) return false;
      if (sede && !(en && (en.horarios || []).includes(sede))) return false;
      return true;
    });
    const total = lista.length;
    lista.sort((a, b) => b.gastado - a.gastado || String(b.alta || '').localeCompare(String(a.alta || '')));
    lista = lista.slice(0, Math.min(Number(limite) || 200, 5000)).map((c) => ({
      email: c.email, nombre: c.nombre, telefono: c.telefono, gastado: c.gastado, compras: c.compras, talleres: c.talleres,
      alcaldia: (c.perfil && c.perfil.alcaldia) || '', motivo: (c.perfil && c.perfil.motivo) || '',
      cumple: c.cumpleMes ? `${c.cumpleDia}/${c.cumpleMes}` : '',
      encuesta: !!(c.perfil && c.perfil.encuesta),
      negocio: (c.perfil && c.perfil.encuesta && c.perfil.encuesta.negocio) || '',
      tallerInteres: (c.perfil && c.perfil.encuesta && (c.perfil.encuesta.talleres || []).join(' | ')) || '',
      horarioSede: (c.perfil && c.perfil.encuesta && (c.perfil.encuesta.horarios || []).join(' | ')) || '',
    }));
    return { total, lista };
  },
  addRegistroQr({ nombre, whatsapp, correo, marcaInteres, aceptaPromociones, aceptaAvisoPrivacidad }) {
    const data = load();
    const item = {
      id: nextId(data.registrosQr),
      nombre: String(nombre || '').trim(),
      whatsapp: String(whatsapp || '').trim(),
      correo: String(correo || '').trim().toLowerCase(),
      marcaInteres: String(marcaInteres || '').trim(),
      aceptaPromociones: !!aceptaPromociones,
      aceptaAvisoPrivacidad: !!aceptaAvisoPrivacidad,
      createdAt: new Date().toISOString(),
    };
    data.registrosQr.push(item);
    if (item.aceptaPromociones) upsertContactoCampana(data, { email: item.correo, nombre: item.nombre, telefono: item.whatsapp });
    save(data);
    return item;
  },
  deleteRegistroQr(id) {
    const data = load();
    data.registrosQr = data.registrosQr.filter((r) => r.id !== Number(id));
    save(data);
  },

  // ---- Clase gratis en sala (p.ej. Pan de Muerto): registro en el sitio +
  // segmentacion al cierre del dia, para dar seguimiento distinto a cada
  // quien segun que paso de verdad (ver clasegratis_* en el contenido para
  // la configuracion del evento: horarios, cupos, precios de la oferta).
  TEMAS_CLASE_GRATIS,
  ESTADOS_MEXICO,
  HORARIOS_VALIDOS_TALLER,
  etiquetasZona,
  getRegistrosClaseGratis() {
    return [...load().registrosClaseGratis].sort((a, b) => b.id - a.id);
  },
  getRegistroClaseGratis(id) {
    return load().registrosClaseGratis.find((r) => r.id === Number(id)) || null;
  },
  updateRegistroClaseGratis(id, patch) {
    const data = load();
    const item = data.registrosClaseGratis.find((r) => r.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  // Ventas del Excel (WhatsApp) por día para /admin/ventas.html (26 dic 2026).
  // Solo conteos, sin datos de clientes. Una carga reemplaza los días que trae.
  setVentasExcelPorDia(filas) {
    const data = load();
    const porDia = Object.fromEntries((data.ventasExcelPorDia || []).map((f) => [f.fecha, f]));
    for (const f of filas) porDia[f.fecha] = f;
    data.ventasExcelPorDia = Object.values(porDia).sort((a, b) => a.fecha.localeCompare(b.fecha));
    data.ventasExcelMeta = { cargadoEn: new Date().toISOString(), filas: filas.length };
    save();
  },
  getVentasExcelPorDia() { return load().ventasExcelPorDia || []; },
  setInscritosPorTaller(filas) {
    const data = load();
    data.inscritosPorTaller = filas;
    data.inscritosPorTallerMeta = { cargadoEn: new Date().toISOString(), filas: filas.length };
    save();
  },
  getInscritosPorTaller() { return { filas: load().inscritosPorTaller || [], meta: load().inscritosPorTallerMeta || null }; },
  getVentasExcelMeta() { return load().ventasExcelMeta || null; },
  // Encuesta de satisfacción de talleres (src/opinionTaller.js, 26 dic 2026).
  addOpinionTaller(r) {
    const data = load();
    if (!Array.isArray(data.opinionesTaller)) data.opinionesTaller = [];
    const id = data.opinionesTaller.reduce((m, l) => Math.max(m, l.id || 0), 0) + 1;
    const item = { id, ...r, creadoEn: new Date().toISOString() };
    data.opinionesTaller.push(item);
    save();
    return item;
  },
  getOpinionesTaller() {
    return load().opinionesTaller || [];
  },
  deleteOpinionTaller(id) {
    const data = load();
    const antes = (data.opinionesTaller || []).length;
    data.opinionesTaller = (data.opinionesTaller || []).filter((l) => l.id !== Number(id));
    if (data.opinionesTaller.length === antes) return false;
    save();
    return true;
  },
  // Página «Lee gratis la receta» (src/recetaGratis.js, 25 dic 2026).
  addLeadRecetaGratis(lead) {
    const data = load();
    if (!Array.isArray(data.leadsRecetaGratis)) data.leadsRecetaGratis = [];
    const id = data.leadsRecetaGratis.reduce((m, l) => Math.max(m, l.id || 0), 0) + 1;
    const item = { id, ...lead, creadoEn: new Date().toISOString() };
    data.leadsRecetaGratis.push(item);
    save();
    return item;
  },
  deleteLeadRecetaGratis(id) {
    const data = load();
    const antes = (data.leadsRecetaGratis || []).length;
    data.leadsRecetaGratis = (data.leadsRecetaGratis || []).filter((l) => l.id !== Number(id));
    if (data.leadsRecetaGratis.length === antes) return false;
    save();
    return true;
  },
  getLeadsRecetaGratis() {
    return load().leadsRecetaGratis || [];
  },
  updateLeadRecetaGratis(id, patch) {
    const l = (load().leadsRecetaGratis || []).find((x) => x.id === Number(id));
    if (!l) return null;
    Object.assign(l, patch);
    save();
    return l;
  },
  contarEventoRecetaGratis(slug, evento) {
    const data = load();
    if (!data.eventosRecetaGratis || typeof data.eventosRecetaGratis !== 'object') data.eventosRecetaGratis = {};
    const dia = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
    const k = `${slug}|${dia}|${evento}`;
    data.eventosRecetaGratis[k] = (data.eventosRecetaGratis[k] || 0) + 1;
    save();
  },
  getEventosRecetaGratis() {
    return load().eventosRecetaGratis || {};
  },

  addRegistroClaseGratis({ nombre, whatsapp, correo, fecha, horario, yaTomoTaller, interesTemas, esDeMexico, estado, pais, aceptaAvisoPrivacidad }) {
    const data = load();
    const fechaTrim = String(fecha || '').trim();
    const horarioTrim = String(horario || '').trim();
    // Tope de registros del horario: se cuenta y se revisa en el mismo paso
    // sincrono que el push de abajo (sin await en medio), asi que dos
    // registros no pueden colarse juntos al mismo cupo lleno aunque lleguen
    // al mismo tiempo -- mismo principio que responderClaseGratis.
    const inscritosEnHorario = data.registrosClaseGratis.filter(
      (r) => r.fecha === fechaTrim && r.horario === horarioTrim
    ).length;
    if (inscritosEnHorario >= this.cupoRegistroClaseGratisPorHorario()) return null;
    const item = {
      id: nextId(data.registrosClaseGratis),
      nombre: String(nombre || '').trim(),
      whatsapp: String(whatsapp || '').trim(),
      correo: String(correo || '').trim().toLowerCase(),
      // Copia de la fecha configurada al momento del registro: si mas
      // adelante se reusa este formulario para otra clase en otra fecha,
      // cada registro conserva a cual clase pertenecia de verdad.
      fecha: fechaTrim,
      horario: horarioTrim,
      yaTomoTaller: !!yaTomoTaller,
      interesTemas: Array.isArray(interesTemas) ? interesTemas.filter((t) => TEMAS_CLASE_GRATIS.includes(t)) : [],
      // De donde es quien se registra, para poder dirigir campañas por zona
      // (ver etiquetasZona, que alimenta la lista de campañas de correo).
      esDeMexico: !!esDeMexico,
      estado: esDeMexico && ESTADOS_MEXICO.includes(estado) ? estado : '',
      pais: !esDeMexico ? String(pais || '').trim().slice(0, 80) : '',
      aceptaAvisoPrivacidad: !!aceptaAvisoPrivacidad,
      asistio: null, // null = sin marcar todavia; true/false al cierre del dia
      compro: '', // '' sin marcar, o 'taller' | 'recetario' si asistio y compro
      seHizoMiembro: false,
      segmento: '',
      // Control de aforo (ver responderClaseGratis): token unico para el
      // link personal del correo "confirma tu lugar".
      confirmToken: crypto.randomUUID(),
      asistencia: '', // '' sin responder, 'si' | 'no' (lo que contesto en el correo)
      confirmado: false, // true solo si contesto 'si' Y alcanzo numero (tiene lugar)
      numeroInscrito: null, // su "gafete": 1..CUPO, se reinicia por horario
      confirmadoEn: null,
      correoConfirmarEnviado: false,
      recordatorio2diasClaseEnviado: false,
      recordatorioMismoDiaClaseEnviado: false,
      // Acceso anticipado (ver src/accesoAnticipado.js): '' | 'apartado' |
      // 'pagado'. accesoTipo: 'presencial' (con ficha) | 'online'.
      accesoEstado: '',
      accesoTipo: '',
      accesoApartadoHasta: null,
      accesoOrderId: null,
      accesoPagadoEn: null,
      accesoCorreoEnviado: false,
      accesoPasoAOnline: false,
      accesoFueraDeZona: false,
      createdAt: new Date().toISOString(),
    };
    data.registrosClaseGratis.push(item);
    upsertContactoCampana(data, {
      email: item.correo,
      nombre: item.nombre,
      telefono: item.whatsapp,
      etiquetas: [`clase-gratis:${slugClaseGratis(item.fecha)}`, `${slugClaseGratis(item.fecha)}:sin-acceso`, ...etiquetasZona(item)],
    });
    save(data);
    return item;
  },
  actualizarSegmentoClaseGratis(id, { asistio, compro, seHizoMiembro }) {
    const data = load();
    const item = data.registrosClaseGratis.find((r) => r.id === Number(id));
    if (!item) return null;
    if (typeof asistio === 'boolean' || asistio === null) item.asistio = asistio;
    if (typeof compro === 'string') item.compro = compro;
    if (typeof seHizoMiembro === 'boolean') item.seHizoMiembro = seHizoMiembro;
    item.segmento = segmentoClaseGratis(item);
    reemplazarEtiquetaSegmento(data, item.correo, item.segmento ? `segmento:${item.segmento}` : '');
    save(data);
    return item;
  },
  deleteRegistroClaseGratis(id) {
    const data = load();
    data.registrosClaseGratis = data.registrosClaseGratis.filter((r) => r.id !== Number(id));
    save(data);
  },

  // ---- Control de aforo de la clase gratis (correo con botones Sí/No +
  // tope de cupo, numero de inscrito por horario) ----
  CUPO_CLASE_GRATIS_POR_HORARIO: 100,
  // Fichas por horario de la master class actual (configurable en /admin).
  // Las clases anteriores al acceso anticipado usaban el tope fijo de 100.
  cupoClaseGratisPorHorario() {
    const n = parseInt(load().content.clasegratis_cupo_horario, 10);
    return Number.isInteger(n) && n > 0 ? n : this.CUPO_CLASE_GRATIS_POR_HORARIO;
  },

  // Tope de registros (antes de cualquier confirmacion) por horario — al
  // llegarle, /clase-gratis.html dice "Agotado" en ese horario y el POST
  // /api/clase-gratis/registro lo rechaza (ver addRegistroClaseGratis).
  CUPO_REGISTRO_CLASE_GRATIS_POR_HORARIO: 400,
  cupoRegistroClaseGratisPorHorario() {
    const n = parseInt(load().content.clasegratis_cupo_registro_horario, 10);
    return Number.isInteger(n) && n > 0 ? n : this.CUPO_REGISTRO_CLASE_GRATIS_POR_HORARIO;
  },
  contarRegistrosClaseGratisPorHorario(fecha, horario) {
    const data = load();
    return data.registrosClaseGratis.filter((r) => r.fecha === fecha && r.horario === horario).length;
  },

  getRegistroClaseGratisPorToken(id, token) {
    const item = load().registrosClaseGratis.find((r) => r.id === Number(id));
    if (!item || !token || item.confirmToken !== token) return null;
    return item;
  },

  // Para el link compartido en el grupo de WhatsApp (uno solo para todos):
  // la persona escribe el correo o el whatsapp con el que se registro. Se
  // busca solo entre los registros de la fecha configurada ahora mismo,
  // para no mezclar con una clase gratis anterior si se reusa el formulario.
  buscarRegistroClaseGratisActivo(correoOTelefono) {
    const data = load();
    const buscado = String(correoOTelefono || '').trim().toLowerCase();
    if (!buscado) return null;
    const fechaActiva = data.content.clasegratis_fecha || '';
    const candidatos = data.registrosClaseGratis
      .filter((r) => r.fecha === fechaActiva)
      .filter((r) => r.correo === buscado || r.whatsapp.replace(/\D/g, '') === buscado.replace(/\D/g, ''))
      .sort((a, b) => b.id - a.id);
    return candidatos[0] || null;
  },

  // Registra la respuesta del boton Sí/No del correo (o del formulario con
  // el link compartido, que siempre manda respuesta 'si'). El numero de
  // inscrito ("gafete") se asigna aqui mismo, en el momento, contando a
  // quienes ya tienen numero en ESE horario+fecha -- como todo pasa en un
  // solo paso sincrono (sin esperar nada en medio), dos personas no pueden
  // recibir el mismo numero aunque le den clic al mismo tiempo. Si el
  // horario ya tiene los 100 numeros repartidos, cae en 'cupoLleno' (misma
  // pagina que 'declinado': invitacion a ver la transmision en vivo). Es
  // idempotente para quien ya tiene numero: reabrir su link solo le vuelve
  // a mostrar el mismo.
  responderClaseGratis(id, respuesta) {
    const data = load();
    const item = data.registrosClaseGratis.find((r) => r.id === Number(id));
    if (!item) return null;

    if (respuesta === 'no') {
      const yaHabiaDichoNo = item.asistencia === 'no';
      item.asistencia = 'no';
      item.confirmado = false;
      item.numeroInscrito = null;
      item.confirmadoEn = null;
      save(data);
      return { item, resultado: yaHabiaDichoNo ? 'yaRespondidoNo' : 'declinado' };
    }

    // respuesta === 'si'
    if (item.confirmado && item.numeroInscrito) {
      return { item, resultado: 'yaConfirmado' };
    }
    const inscritosEnHorario = data.registrosClaseGratis.filter(
      (r) => r.horario === item.horario && r.fecha === item.fecha && r.confirmado && r.numeroInscrito
    ).length;
    if (inscritosEnHorario < this.cupoClaseGratisPorHorario()) {
      item.asistencia = 'si';
      item.confirmado = true;
      item.numeroInscrito = inscritosEnHorario + 1;
      item.confirmadoEn = new Date().toISOString();
      save(data);
      return { item, resultado: 'confirmado' };
    }
    item.asistencia = 'si';
    item.confirmado = false;
    item.numeroInscrito = null;
    save(data);
    return { item, resultado: 'cupoLleno' };
  },

  // Para el panel de /admin: cuantos hay por horario -- registrados,
  // inscritos con numero (contra el tope), los que dijeron que no y los
  // que dijeron que si pero ya no alcanzaron numero (cupo lleno).
  resumenConfirmacionesClaseGratis(fecha) {
    const data = load();
    const deEstaFecha = data.registrosClaseGratis.filter((r) => r.fecha === fecha);
    const horarios = [...new Set(deEstaFecha.map((r) => r.horario))];
    const ahora = new Date().toISOString();
    return horarios.map((horario) => {
      const delHorario = deEstaFecha.filter((r) => r.horario === horario);
      const pagados = delHorario.filter((r) => r.accesoEstado === 'pagado');
      return {
        // Acceso anticipado: fichas pagadas (presencial), compras en linea,
        // fichas apartadas mientras alguien paga, e ingreso del horario.
        accesoPresencial: pagados.filter((r) => r.accesoTipo === 'presencial').length,
        accesoOnline: pagados.filter((r) => r.accesoTipo === 'online').length,
        accesoApartados: delHorario.filter((r) => r.accesoEstado === 'apartado' && r.accesoApartadoHasta && r.accesoApartadoHasta > ahora).length,
        accesoIngreso: pagados.reduce((acc, r) => acc + (Number(r.accesoMonto) || 0), 0),
        horario,
        registrados: delHorario.length,
        confirmados: delHorario.filter((r) => r.confirmado && r.numeroInscrito).length,
        declinados: delHorario.filter((r) => r.asistencia === 'no').length,
        cupoLleno: delHorario.filter((r) => r.asistencia === 'si' && !r.confirmado).length,
        sinResponder: delHorario.filter((r) => !r.asistencia).length,
        // Respuestas del correo "¿Asistirás?" (asistenciaMc).
        pagadosLista: pagados.map((r) => `#${r.numeroInscrito || '?'} ${r.nombre || r.correo}${r.accesoTipo === 'online' ? ' (en línea)' : ''}`),
        dijoSi: delHorario.filter((r) => r.asistenciaMc === 'si').map((r) => r.nombre || r.correo),
        dijoNo: delHorario.filter((r) => r.asistenciaMc === 'no').map((r) => r.nombre || r.correo),
        enLineaPorCupo: delHorario.filter((r) => r.asistenciaMc === 'lleno').map((r) => r.nombre || r.correo),
        ocupados: delHorario.filter((r) => (r.confirmado && r.numeroInscrito) || r.asistenciaMc === 'si').length,
        cupo: this.cupoClaseGratisPorHorario(),
      };
    });
  },

  // ---- Envio masivo del correo "confirma tu lugar" (uno solo a la vez,
  // para esta clase) -- mismo motivo de resumibilidad que las campañas:
  // son cientos de correos, puede tardar minutos y el servidor se puede
  // reiniciar a la mitad (ej. un deploy).
  getEnvioConfirmacionClaseGratis() {
    return load().envioConfirmacionClaseGratis;
  },
  iniciarEnvioConfirmacionClaseGratis(registroIds) {
    const data = load();
    data.envioConfirmacionClaseGratis = {
      // Fecha de la clase a la que pertenece este envio: el acceso
      // anticipado se considera abierto solo para esa fecha.
      fecha: data.content.clasegratis_fecha || '',
      registroIds,
      enviadosIds: [],
      fallidosIds: [],
      total: registroIds.length,
      estado: 'enviando',
      ultimoError: '',
      createdAt: new Date().toISOString(),
      terminadaAt: null,
    };
    save(data);
    return data.envioConfirmacionClaseGratis;
  },
  marcarRecordatorioClaseGratisEnviado(id, campoBandera) {
    const data = load();
    const item = data.registrosClaseGratis.find((r) => r.id === Number(id));
    if (!item) return null;
    item[campoBandera] = true;
    save(data);
    return item;
  },
  registrarResultadoEnvioConfirmacionClaseGratis(id, exito, errorMsg) {
    const data = load();
    const envio = data.envioConfirmacionClaseGratis;
    if (!envio) return;
    if (exito) envio.enviadosIds.push(Number(id));
    else {
      envio.fallidosIds.push(Number(id));
      envio.ultimoError = errorMsg || '';
    }
    if (envio.enviadosIds.length + envio.fallidosIds.length >= envio.total) {
      envio.estado = 'terminada';
      envio.terminadaAt = new Date().toISOString();
    }
    save(data);
  },

  // ---- Registro gratis para ver la clase en vivo (lunes a jueves): no
  // reemplaza el acceso de quien paga o es miembro, es una puerta extra
  // para quien no tiene ninguna de las dos. Es un registro UNICO (no se
  // vuelve a pedir en cada sesion): el acceso concedido se guarda en
  // cookies de largo plazo del navegador (ver accesoClaseEnVivoDeRequest
  // en src/routes/api.js), no aqui — esta lista es solo el historial de
  // quien se registro, para campañas y reportes.
  getRegistrosVideoEnVivo() {
    return [...load().registrosVideoEnVivo].sort((a, b) => b.id - a.id);
  },
  addRegistroVideoEnVivo({ nombre, whatsapp, correo, fecha, yaTomoTaller, interesTemas, esDeMexico, estado, pais, aceptaAvisoPrivacidad }) {
    const data = load();
    const item = {
      id: nextId(data.registrosVideoEnVivo),
      nombre: String(nombre || '').trim(),
      whatsapp: String(whatsapp || '').trim(),
      correo: String(correo || '').trim().toLowerCase(),
      fecha: String(fecha || '').trim(),
      yaTomoTaller: !!yaTomoTaller,
      interesTemas: Array.isArray(interesTemas) ? interesTemas.filter((t) => TEMAS_CLASE_GRATIS.includes(t)) : [],
      esDeMexico: !!esDeMexico,
      estado: esDeMexico && ESTADOS_MEXICO.includes(estado) ? estado : '',
      pais: !esDeMexico ? String(pais || '').trim().slice(0, 80) : '',
      aceptaAvisoPrivacidad: !!aceptaAvisoPrivacidad,
      // Si de verdad tocó "ya me uní" en el paso 2 (ver
      // confirmarComunidadVideoEnVivo). Util para saber quien solo llenó el
      // formulario pero no se unió de verdad al grupo.
      comunidadConfirmada: false,
      // Recordatorio manual de "hoy es tu clase" (ver POST
      // /admin/api/clase-en-vivo/recordatorio-hoy): evita que un segundo
      // clic en el boton le vuelva a mandar el correo a quien ya lo recibio.
      recordatorioHoyEnviado: false,
      createdAt: new Date().toISOString(),
    };
    data.registrosVideoEnVivo.push(item);
    upsertContactoCampana(data, {
      email: item.correo,
      nombre: item.nombre,
      telefono: item.whatsapp,
      etiquetas: ['video-en-vivo', ...etiquetasZona(item)],
    });
    save(data);
    return item;
  },
  // Marca el registro mas reciente de ese correo como "ya se unio a la
  // comunidad" (paso 2). Si no hay ningun registro con ese correo (ej. el
  // navegador ya traia la cookie de "registrado" pero no se mando correo
  // porque fue una visita de regreso), simplemente no hace nada — el
  // acceso de todas formas se concede por la cookie, esto es solo para
  // enriquecer el reporte.
  confirmarComunidadVideoEnVivo(correo) {
    const data = load();
    const limpio = String(correo || '').trim().toLowerCase();
    if (!limpio) return null;
    const candidatos = data.registrosVideoEnVivo.filter((r) => r.correo === limpio && !r.comunidadConfirmada);
    if (!candidatos.length) return null;
    const item = candidatos.reduce((a, b) => (a.id > b.id ? a : b));
    item.comunidadConfirmada = true;
    save(data);
    return item;
  },
  deleteRegistroVideoEnVivo(id) {
    const data = load();
    data.registrosVideoEnVivo = data.registrosVideoEnVivo.filter((r) => r.id !== Number(id));
    save(data);
  },
  marcarRecordatorioHoyVideoEnVivoEnviado(id) {
    const data = load();
    const item = data.registrosVideoEnVivo.find((r) => r.id === Number(id));
    if (!item) return null;
    item.recordatorioHoyEnviado = true;
    save(data);
    return item;
  },

  // ---- Biblioteca de clases en vivo grabadas (exclusiva para miembros) ----
  getBibliotecaClases() {
    return [...load().bibliotecaClases].sort((a, b) => b.id - a.id);
  },
  addClaseBiblioteca({ titulo, descripcion, youtubeId, fecha }) {
    const data = load();
    const item = {
      id: nextId(data.bibliotecaClases),
      titulo: String(titulo || '').trim(),
      descripcion: String(descripcion || '').trim(),
      youtubeId: String(youtubeId || '').trim(),
      fecha: fecha || new Date().toISOString().slice(0, 10),
      recetarioUrl: '',
      recetarioNombre: '',
      createdAt: new Date().toISOString(),
    };
    data.bibliotecaClases.push(item);
    save(data);
    return item;
  },
  updateClaseBiblioteca(id, patch) {
    const data = load();
    const item = data.bibliotecaClases.find((c) => c.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },
  deleteClaseBiblioteca(id) {
    const data = load();
    data.bibliotecaClases = data.bibliotecaClases.filter((c) => c.id !== Number(id));
    save(data);
  },

  // ---- Contactos para campañas de correo masivo (lista propia, separada de
  // "subscribers"/"users") ----
  // Correos de personas que de verdad hicieron algo en endulcora.com: se
  // registraron, compraron o iniciaron una compra, se suscribieron o se
  // inscribieron a un taller o a una clase. Deja fuera a los contactos que
  // solo llegaron por una importacion de CSV.
  correosConInteraccion() {
    const data = load();
    const correos = new Set();
    const sumar = (v) => { const c = String(v || '').trim().toLowerCase(); if (c) correos.add(c); };
    (data.users || []).forEach((u) => sumar(u.email));
    (data.orders || []).forEach((o) => sumar(o.email));
    (data.subscribers || []).forEach((x) => sumar(x.email));
    (data.inscripcionesTaller || []).forEach((x) => sumar(x.correo));
    (data.registrosQr || []).forEach((x) => sumar(x.correo));
    (data.registrosClaseGratis || []).forEach((x) => sumar(x.correo));
    (data.registrosVideoEnVivo || []).forEach((x) => sumar(x.correo));
    return correos;
  },
  getContactosCampana() {
    const d = load();
    // Solo recalcula las etiquetas si cambiaron los registros (cuantos hay
    // y cuantos pagaron): esta lista se pide muchas veces y son 15 mil
    // contactos.
    const regs = d.registrosClaseGratis || [];
    const huella = `${regs.length}:${regs.filter((r) => r.accesoEstado === 'pagado').length}:${(d.contactosCampana || []).length}`;
    if (huella !== huellaEtiquetasClaseGratis) {
      huellaEtiquetasClaseGratis = huella;
      if (sincronizarEtiquetasClaseGratis(d)) save(d);
    }
    return [...d.contactosCampana]
      .map((c) => (Array.isArray(c.etiquetas) ? c : { ...c, etiquetas: [] }))
      .sort((a, b) => b.id - a.id);
  },
  importarContactosCampana(lista) {
    const data = load();
    let agregados = 0;
    let actualizados = 0;
    for (const fila of lista) {
      const nuevo = upsertContactoCampana(data, fila);
      if (nuevo === null) continue;
      if (nuevo) agregados += 1;
      else actualizados += 1;
    }
    save(data);
    return { agregados, actualizados, total: data.contactosCampana.length };
  },
  deleteContactoCampana(id) {
    const data = load();
    data.contactosCampana = data.contactosCampana.filter((c) => c.id !== Number(id));
    save(data);
  },
  // Se usa desde el link "dejar de recibir correos" al final de cada
  // campaña: el token evita que cualquiera pueda desactivar el correo de
  // otra persona solo adivinando su id.
  desuscribirContactoCampanaPorToken(id, token) {
    const data = load();
    const item = data.contactosCampana.find((c) => c.id === Number(id) && c.unsubToken === token);
    if (!item) return null;
    item.activo = false;
    save(data);
    return item;
  },

  // ---- Historial de campañas de correo enviadas ----
  // Guarda el contenido completo y la lista de a quien le toca (contactoIds)
  // junto con quien ya quedo procesado (enviadosIds/fallidosIds), para poder
  // retomar el envio exactamente donde se quedo si el servidor se reinicia
  // a la mitad (ej. un deploy) en vez de perder el resto de la campaña.
  getCampanasCorreo() {
    return [...load().campanasCorreo].sort((a, b) => b.id - a.id);
  },
  getCampanaCorreo(id) {
    return load().campanasCorreo.find((c) => c.id === Number(id)) || null;
  },
  addCampanaCorreo({ asunto, cuerpoHtml, imagenes, archivos, videoUrl, botonTexto, contactoIds, plantilla, ebookIds }) {
    const data = load();
    const item = {
      id: nextId(data.campanasCorreo),
      asunto,
      cuerpoHtml,
      imagenes: imagenes || [],
      archivos: archivos || [],
      videoUrl: videoUrl || '',
      // Texto del boton que acompaña a videoUrl -- por defecto "Ver video"
      // (lo que ya hacia antes), pero si el link no es un video (ej. la
      // pagina de compra de un taller) se puede poner otro texto.
      botonTexto: String(botonTexto || '').trim(),
      // plantilla 'buen-fin': correo con diseño propio de la promocion (ver
      // src/campanas.js); ebookIds son las portadas que lleva.
      plantilla: plantilla || '',
      ebookIds: ebookIds || [],
      contactoIds: contactoIds || [],
      enviadosIds: [],
      omitidosIds: [],
      fallidosIds: [],
      total: (contactoIds || []).length,
      enviados: 0,
      fallidos: 0,
      ultimoError: '',
      estado: 'enviando',
      createdAt: new Date().toISOString(),
      terminadaAt: null,
    };
    data.campanasCorreo.push(item);
    save(data);
    return item;
  },
  // Contacto que ya no se debe procesar (ej. compro en la promocion
  // mientras el envio iba avanzando): no cuenta como enviado ni fallido.
  omitirContactoCampana(id, contactoId) {
    const data = load();
    const item = data.campanasCorreo.find((c) => c.id === Number(id));
    if (!item) return null;
    if (!Array.isArray(item.omitidosIds)) item.omitidosIds = [];
    item.omitidosIds.push(contactoId);
    item.omitidos = item.omitidosIds.length;
    save(data);
    return item;
  },
  // Se llama una vez por cada contacto procesado, para que quede guardado de
  // inmediato quien ya recibio su correo (o fallo) y no se repita al retomar.
  registrarResultadoCampana(id, contactoId, exito, errorMsg) {
    const data = load();
    const item = data.campanasCorreo.find((c) => c.id === Number(id));
    if (!item) return null;
    if (exito) {
      item.enviadosIds.push(contactoId);
    } else {
      item.fallidosIds.push(contactoId);
      if (errorMsg) item.ultimoError = String(errorMsg);
    }
    item.enviados = item.enviadosIds.length;
    item.fallidos = item.fallidosIds.length;
    save(data);
    return item;
  },
  actualizarCampanaCorreo(id, patch) {
    const data = load();
    const item = data.campanasCorreo.find((c) => c.id === Number(id));
    if (!item) return null;
    Object.assign(item, patch);
    save(data);
    return item;
  },

  // ---- Reseñas de alumnos ----
  getResenas(onlyPublicadas = false) {
    const data = load();
    const items = [...data.resenas].sort((a, b) => b.id - a.id);
    return onlyPublicadas ? items.filter((r) => r.publicado) : items;
  },
  addResena({ userId, nombreAutor, texto, estrellas, imagen, imagenNombre, fotoAutor }) {
    const data = load();
    const item = {
      id: nextId(data.resenas),
      userId: userId || null,
      nombreAutor: String(nombreAutor || '').trim(),
      texto: String(texto || '').trim(),
      estrellas: Math.max(1, Math.min(5, Number(estrellas) || 5)),
      imagen: imagen || '',
      imagenNombre: imagenNombre || '',
      fotoAutor: fotoAutor || '',
      publicado: false,
      createdAt: new Date().toISOString(),
    };
    data.resenas.push(item);
    save(data);
    return item;
  },
  updateResena(id, patch) {
    const data = load();
    const item = data.resenas.find((r) => r.id === Number(id));
    if (!item) return null;
    if (typeof patch.publicado === 'boolean') item.publicado = patch.publicado;
    if (typeof patch.texto === 'string') item.texto = patch.texto;
    if (typeof patch.imagen === 'string') item.imagen = patch.imagen;
    if (typeof patch.imagenNombre === 'string') item.imagenNombre = patch.imagenNombre;
    save(data);
    return item;
  },
  deleteResena(id) {
    const data = load();
    const item = data.resenas.find((r) => r.id === Number(id));
    data.resenas = data.resenas.filter((r) => r.id !== Number(id));
    save(data);
    return item || null;
  },

  // ---- Comunidad: publicaciones del admin, con comentarios de clientes ----
  getPublicacionesComunidad() {
    const data = load();
    return [...data.publicacionesComunidad].sort((a, b) => b.id - a.id);
  },
  getPublicacionComunidad(id) {
    return load().publicacionesComunidad.find((p) => p.id === Number(id)) || null;
  },
  addPublicacionComunidad({ titulo, texto }) {
    const data = load();
    const item = {
      id: nextId(data.publicacionesComunidad),
      titulo: String(titulo || '').trim(),
      texto: String(texto || '').trim(),
      imagen: '',
      imagenNombre: null,
      video: '',
      videoNombre: '',
      userId: null,
      nombreAutor: '',
      fotoAutor: '',
      estado: 'aprobado',
      createdAt: new Date().toISOString(),
    };
    data.publicacionesComunidad.push(item);
    save(data);
    return item;
  },
  // Publicacion hecha por un cliente (foto o video + descripcion), como una
  // red social: se publica de inmediato (aparece en /comunidad sin esperar
  // aprobacion). El admin conserva el control desde /admin para borrarla
  // despues si hace falta.
  addPublicacionComunidadCliente({ userId, nombreAutor, fotoAutor, texto, imagen, imagenNombre, video, videoNombre }) {
    const data = load();
    const item = {
      id: nextId(data.publicacionesComunidad),
      titulo: '',
      texto: String(texto || '').trim(),
      imagen: imagen || '',
      imagenNombre: imagenNombre || null,
      video: video || '',
      videoNombre: videoNombre || '',
      userId: userId || null,
      nombreAutor: String(nombreAutor || '').trim(),
      fotoAutor: fotoAutor || '',
      estado: 'aprobado',
      createdAt: new Date().toISOString(),
    };
    data.publicacionesComunidad.push(item);
    save(data);
    return item;
  },
  updatePublicacionComunidad(id, patch) {
    const data = load();
    const item = data.publicacionesComunidad.find((p) => p.id === Number(id));
    if (!item) return null;
    if (typeof patch.titulo === 'string') item.titulo = patch.titulo;
    if (typeof patch.texto === 'string') item.texto = patch.texto;
    if (typeof patch.imagen === 'string') item.imagen = patch.imagen;
    if (typeof patch.imagenNombre === 'string' || patch.imagenNombre === null) item.imagenNombre = patch.imagenNombre;
    if (typeof patch.video === 'string') item.video = patch.video;
    if (typeof patch.videoNombre === 'string') item.videoNombre = patch.videoNombre;
    if (typeof patch.estado === 'string') item.estado = patch.estado;
    save(data);
    return item;
  },
  deletePublicacionComunidad(id) {
    const data = load();
    const item = data.publicacionesComunidad.find((p) => p.id === Number(id));
    data.publicacionesComunidad = data.publicacionesComunidad.filter((p) => p.id !== Number(id));
    data.mensajesComunidad = data.mensajesComunidad.filter((m) => m.publicacionId !== Number(id));
    save(data);
    return item || null;
  },

  getMensajesComunidad(publicacionId) {
    const data = load();
    let items = [...data.mensajesComunidad];
    if (publicacionId) items = items.filter((m) => m.publicacionId === Number(publicacionId));
    return items.sort((a, b) => a.id - b.id);
  },
  addMensajeComunidad({ publicacionId, userId, nombre, texto, imagen, imagenNombre, fotoAutor }) {
    const data = load();
    const item = {
      id: nextId(data.mensajesComunidad),
      publicacionId: Number(publicacionId),
      userId,
      nombre: String(nombre || '').trim(),
      texto: String(texto || '').trim(),
      imagen: imagen || '',
      imagenNombre: imagenNombre || '',
      fotoAutor: fotoAutor || '',
      createdAt: new Date().toISOString(),
    };
    data.mensajesComunidad.push(item);
    save(data);
    return item;
  },
  deleteMensajeComunidad(id) {
    const data = load();
    const item = data.mensajesComunidad.find((m) => m.id === Number(id));
    data.mensajesComunidad = data.mensajesComunidad.filter((m) => m.id !== Number(id));
    save(data);
    return item || null;
  },
};
