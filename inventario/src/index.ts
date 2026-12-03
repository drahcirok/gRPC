import express,{Request, Response} from "express";
import { iniciarGrpc } from "./grpc";

const PORT= Number(process.env.PORT??3001);

const RETARDO_MS=Number(process.env.RETARDO_MS??1000);
const stock= new Map<string,number>([
["Laptop-14",5],
["MOUSE-USB",40],
["BURGOS-USB",25],
["TECLADO-ES",12],
["MONITOR-24",0]

]);
const esperar = (ms:number)=> new Promise <void>((r)=> setTimeout(r,ms));
const app= express();
app.use(express.json());
let lentas = 0;

// Provoca respuestas lentas después de reservar, incluso en reintentos.
app.post("/caos", (req: Request, res: Response) => {
    const entrada = req.body?.lentas ?? req.query.lentas;
    const valor = typeof entrada === "string" && /^\d+$/.test(entrada) ? Number(entrada) : entrada;
    if (!Number.isInteger(valor) || valor < 0) {
        res.status(400).json({error: "lentas debe ser un entero no negativo"});
        return;
    }
    lentas = valor;
    console.log(`[inventario] caos configurado: lentas=${lentas}`);
    res.json({lentas});
});

function consumirLenta(): boolean {
    if (lentas <= 0) return false;
    lentas--;
    console.log(`[inventario] respuesta lenta; quedan ${lentas}`);
    return true;
}

app.get("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "inventario"});
});


app.get("/stock/:sku", async (req: Request<{sku: string}>,res: Response) =>{

    if(RETARDO_MS>0) await esperar ( RETARDO_MS);
    
    const disponible= stock.get(req.params.sku);

    if(disponible===undefined){
        res.status(404).json({error: "sku no encontrado "+req.params.sku});
        return;
    }
    res.json({sku: req.params.sku, disponible});

    });


app.listen(PORT,()=>{

    console.log("servicios de inventario escuchando en el puerto: "+PORT+ " retraso: "+RETARDO_MS+"ms");
});

iniciarGrpc(stock, RETARDO_MS, consumirLenta);
