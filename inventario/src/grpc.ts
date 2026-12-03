import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const GRPC_PORT = Number(process.env.GRPC_PORT ?? 50051);

const definicion = protoLoader.loadSync(path.join(__dirname, "../proto/inventario.proto"), {
  keepCase: true,
  defaults: true,
});
const paquete = grpc.loadPackageDefinition(definicion) as any;

interface SolicitudStock {
  sku: string;
}

interface Stock {
  sku: string;
  disponible: number;
}

interface SolicitudReserva {
  sku: string;
  cantidad: number;
  clave_idempotencia: string;
}

interface Reserva {
  sku: string;
  reservado: number;
  restante: number;
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function iniciarGrpc(stock: Map<string, number>, retardoMs: number, consumirLenta: () => boolean) {
  const reservas = new Map<string, { sku: string; cantidad: number; respuesta: Reserva }>();
  async function consultarStock(
    call: grpc.ServerUnaryCall<SolicitudStock, Stock>,
    callback: grpc.sendUnaryData<Stock>,
  ) {
    if (retardoMs > 0) await esperar(retardoMs);
    const sku = call.request.sku;
    const disponible = stock.get(sku);
    if (disponible === undefined) {
      callback({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
      return;
    }
    callback(null, { sku, disponible });
  }

  async function reservar(
    call: grpc.ServerUnaryCall<SolicitudReserva, Reserva>,
    callback: grpc.sendUnaryData<Reserva>,
  ) {
    const { sku, cantidad, clave_idempotencia: clave } = call.request;
    // No hay espera entre la consulta de la clave y la modificación del stock.
    const previa = clave ? reservas.get(clave) : undefined;
    if (previa && (previa.sku !== sku || previa.cantidad !== cantidad)) {
      console.log(`[inventario] clave ${clave}: ALREADY_EXISTS (datos distintos)`);
      callback({ code: grpc.status.ALREADY_EXISTS, details: "La clave ya se usó con otros datos" });
      return;
    }
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: "cantidad debe ser un entero mayor que 0" });
      return;
    }
    if (previa) {
      console.log(`[inventario] clave ${clave}: reserva reproducida`);
      if (consumirLenta()) await esperar(Number(process.env.CAOS_RETARDO_MS ?? 3000));
      else if (retardoMs > 0) await esperar(retardoMs);
      callback(null, previa.respuesta);
      return;
    }
    const disponible = stock.get(sku);
    if (disponible === undefined) {
      callback({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
      return;
    }
    if (disponible < cantidad) {
      callback({ code: grpc.status.FAILED_PRECONDITION, details: "stock insuficiente; disponible: " + disponible });
      return;
    }
    const restante = disponible - cantidad;
    stock.set(sku, restante);
    const respuesta = { sku, reservado: cantidad, restante };
    if (clave) reservas.set(clave, { sku, cantidad, respuesta });
    console.log(`[inventario] clave ${clave || "(sin clave)"}: reservadas ${cantidad} de ${sku}; quedan ${restante}`);
    if (consumirLenta()) await esperar(Number(process.env.CAOS_RETARDO_MS ?? 3000));
    else if (retardoMs > 0) await esperar(retardoMs);
    callback(null, respuesta);
  }

  const servidor = new grpc.Server();
  servidor.addService(paquete.inventario.Inventario.service, {
    ConsultarStock: consultarStock,
    Reservar: reservar,
  });
  servidor.bindAsync(`0.0.0.0:${GRPC_PORT}`, grpc.ServerCredentials.createInsecure(), (err) => {
    if (err) throw err;
    console.log("gRPC de inventario escuchando en el puerto: " + GRPC_PORT);
  });
}
