// node test/membresia-suspension-erronea.js
const path=require('path').join(__dirname,'..','src')+'/';
const stub=(m,e)=>{require.cache[require.resolve(path+m)]={exports:e};};
stub('store',{getUsers:()=>[]}); stub('email',{}); stub('config',{SITE_URL:''});
stub('membresiaRegalo',{regaloActivo:()=>false});
const m=require(path+'membresiaMorosos');
const a=(n,c)=>{console.log((c?'OK ':'FALLA ')+n); if(!c) process.exitCode=1;};
const ap=f=>({estado:'aprobado',fecha:f,mp:true});
// Caso Rocío: cobro aprobado el 21 nov, suspendida horas después.
const rocio={id:1,membresiaEstado:'cancelada',membresiaPreapprovalId:'x',membresiaSuspendidaEn:'2026-11-22T00:59:22Z'};
a('Rocío: la suspensión fue un error',!!m.cobroQueCubria(rocio,[ap('2026-11-21T15:04:08-04:00')]));
a('cobro de 29 días antes: error',!!m.cobroQueCubria(rocio,[ap('2026-10-24T12:00:00Z')]));
a('cobro de 36 días antes: suspensión correcta',!m.cobroQueCubria(rocio,[ap('2026-10-16T12:00:00Z')]));
a('sin cobros: suspensión correcta',!m.cobroQueCubria(rocio,[]));
a('cobro rechazado no cuenta',!m.cobroQueCubria(rocio,[{estado:'rechazado',fecha:'2026-11-21T12:00:00Z'}]));
// Con el cobro de Mercado Pago a la vista, la revisión no la toma como morosa.
const activa={id:2,email:'a@a',membresiaEstado:'activa',membresiaPreapprovalId:'x',membresiaPrimeraActivacion:'2026-10-20T00:00:00Z'};
const ahora=new Date('2026-11-22T00:59:22Z');
a('pagó el 21 nov: no se suspende',!m.estaMoroso(activa,[ap('2026-11-21T15:04:08-04:00')],ahora));
a('pagó hace 33 días (dentro de la gracia): no se suspende',!m.estaMoroso(activa,[ap('2026-10-20T00:00:00Z')],ahora));
a('último pago hace 40 días: sí se suspende',m.estaMoroso(activa,[ap('2026-10-13T00:00:00Z')],ahora));
