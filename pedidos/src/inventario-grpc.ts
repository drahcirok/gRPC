import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const INVENTARIO_GRPC = process.env.INVENTARIO_GRPC ?? "localhost:50051";
const PLAZO_MS = Number(process.env.TIMEOUT_MS ?? 2000);

const definicion = protoLoader.loadSync(path.join(__dirname, "../proto/inventario.proto"), {
  keepCase: true,
  defaults: true,
});
const paquete = grpc.loadPackageDefinition(definicion) as any;
const inventario = new paquete.inventario.Inventario(INVENTARIO_GRPC, grpc.credentials.createInsecure());

function llamarUnaVez<T>(metodo: string, peticion: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const plazo = new Date(Date.now() + PLAZO_MS);
    inventario[metodo](peticion, { deadline: plazo }, (err: grpc.ServiceError | null, respuesta: T) => {
      if (err) reject(err);
      else resolve(respuesta);
    });
  });
}

const esperar = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function llamar<T>(metodo: string, peticion: object): Promise<T> {
  const intentos = metodo === "Reservar" ? 3 : 1;
  for (let intento = 1; intento <= intentos; intento++) {
    try {
      console.log(`[pedidos] ${metodo}, intento ${intento}/${intentos}`);
      return await llamarUnaVez<T>(metodo, peticion);
    } catch (error) {
      const codigo = (error as grpc.ServiceError).code;
      console.error(`[pedidos] ${metodo}, intento ${intento}: ${grpc.status[codigo] ?? "ERROR_INTERNO"}`);
      if (intento === intentos || (codigo !== grpc.status.UNAVAILABLE && codigo !== grpc.status.DEADLINE_EXCEEDED)) {
        throw error;
      }
      const topeMs = 200 * 2 ** (intento - 1);
      const esperaMs = Math.round(topeMs / 2 + Math.random() * topeMs / 2);
      console.warn(`[pedidos] reintentando en ${esperaMs} ms`);
      await esperar(esperaMs);
    }
  }
  throw new Error("No se pudo completar la llamada");
}

const HTTP_DE: Record<number, number> = {
  [grpc.status.INVALID_ARGUMENT]: 400,
  [grpc.status.NOT_FOUND]: 404,
  [grpc.status.FAILED_PRECONDITION]: 409,
  [grpc.status.UNAVAILABLE]: 503,
  [grpc.status.DEADLINE_EXCEEDED]: 504,
  [grpc.status.ALREADY_EXISTS]: 422,
};

export function aHttp(e: unknown) {
  const err = e as grpc.ServiceError;
  if (typeof err.code !== "number") {
    return { status: 500, cuerpo: { error: "ERROR_INTERNO", motivo: String(e) } };
  }
  return { status: HTTP_DE[err.code] ?? 502, cuerpo: { error: grpc.status[err.code], motivo: err.details } };
}
