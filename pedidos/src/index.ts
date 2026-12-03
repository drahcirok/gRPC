import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto"; // ES PARA GENERAR VALORES ALEATOREOS
import {contarPrimos} from "./calculo"; ///
import {Worker} from "node:worker_threads"; // importar el uso de lworker 
import path from "node:path"
import { llamar, aHttp } from "./inventario-grpc";

const PORT= Number(process.env.PORT?? 3000);
const INVENTARIO_URL= process.env.INVENTARIO_URL ?? "http://localhost:3001";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 2000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)


interface Pedido {
    id: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidos: Pedido []=[];
const pedidosPorClave = new Map<string, { sku: string; cantidad: number; pedido: Pedido }>();
const clavesEnProceso = new Set<string>();
const app= express();
app.use(express.json());

// consulta salud del servicio
app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

/// listado de pedidos
app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json(pedidos);

});
// saervicio de ingreso de pedidos

app.post("/pedidos",async(req: Request, res: Response )=>{
const {sku, cantidad}= req.body??{};
if (typeof sku !== "string" || typeof cantidad !== "number" || !Number.isInteger(cantidad) || cantidad < -2147483648 || cantidad > 2147483647){
     res.status(400).json ({error: "sku debe ser texto y cantidad un entero de 32 bits"});
     return;

}
const inicio = performance.now(); // tomar el tiempo de inicio
const clave = req.get("Idempotency-Key")?.trim() || randomUUID();
const previo = pedidosPorClave.get(clave);
if (previo) {
    if (previo.sku !== sku || previo.cantidad !== cantidad) {
        console.log(`[pedidos] clave ${clave}: conflicto con pedido existente`);
        res.status(422).json({error: "IDEMPOTENCY_KEY_CONFLICT", motivo: "La clave ya se usó con otros datos"});
        return;
    }
    console.log(`[pedidos] clave ${clave}: pedido reproducido`);
    res.set("Idempotent-Replayed", "true").status(201).json(previo.pedido);
    return;
}
if (clavesEnProceso.has(clave)) {
    console.log(`[pedidos] clave ${clave}: pedido en proceso`);
    res.status(409).json({error: "IDEMPOTENCY_KEY_IN_PROGRESS", motivo: "La clave está en proceso"});
    return;
}
clavesEnProceso.add(clave);

try{
        await llamar<{ sku: string; reservado: number; restante: number }>("Reservar", { sku, cantidad, clave_idempotencia: clave });
        const pedido: Pedido = {id : randomUUID(), sku, cantidad, creadoEn: new Date().toISOString()};
        pedidos.push(pedido);
        pedidosPorClave.set(clave, {sku, cantidad, pedido});
        console.log(`[pedidos] clave ${clave}: pedido ${pedido.id} creado`);
        res.status(201).json(pedido);

    } catch (error) {
            const duracionMs= Math.round( performance.now() - inicio);
            const { status, cuerpo } = aHttp(error);
            console.error("[pedidos] " + cuerpo.error + ": " + cuerpo.motivo);
            res.status(status).json({ ...cuerpo, duracionMs });
} finally {
            clavesEnProceso.delete(clave);
}
});


/////
    function leerN(req: Request):number{
        const n = Number(req.query.n ?? REPORTE_N);
        return Number.isInteger(n) && n>0 && n<=50_000_000 ? n : REPORTE_N;
    };

app.get("/reporte/bloqueante",(req: Request, res: Response )=>{
    const n= leerN(req);
    const inicio= performance.now();
    const primos= contarPrimos(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"bloqueando",n, primos, duracionMs});
});

/// con el hilo del worker
// importar libreria de path y worker
//import {Worker} from "node:worker_threads"; // importar el uso de lworker 
//import path from "node:path"

function contarPrimosenWorker(n:number): Promise<number>{

    return new Promise (( resolve,reject)=>{
            const archivo = path.join (__dirname, "worker-reporte.js");
            const w= new Worker(archivo, {workerData:{n}});
        w.once("message",(primos: number) => resolve(primos) );
        w.once("error",reject);

        });

};

app.get("/reporte/worker", async (req: Request, res: Response )=>{
 const n= leerN(req);
    const inicio= performance.now();
    const primos= await contarPrimosenWorker(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"worker",n, primos, duracionMs});

});

// puerto en el que escucha
app.listen(PORT,()=>{

console.log("servivio de pedidos escuchando en el puerto: "+PORT+ " inventario: "+INVENTARIO_URL+ " timeout: "+TIMEOUT_MS+"ms");        


});







