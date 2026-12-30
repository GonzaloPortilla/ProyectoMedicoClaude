import "server-only";
import { crc32, deflateRawSync } from "node:zlib";

/**
 * Escritor ZIP mínimo y por streaming (sin dependencias).
 *
 * Cada entrada se comprime y se emite apenas está lista, así la memoria queda acotada al
 * archivo más grande (máx. 20 MB por archivo en Vitalia) y no al paquete completo.
 * Formato ZIP clásico (sin ZIP64): hasta 65.535 entradas y 4 GB — suficiente para una
 * historia personal; si se supera, falla de forma explícita en lugar de generar un ZIP roto.
 * Nombres en UTF-8 (bit 11).
 */

export type ZipEntry = { name: string; data: Buffer | string; date?: Date };

const ALREADY_COMPRESSED = /\.(jpe?g|png|webp|heic|heif|gif|zip|gz|mp4|mp3)$/i;
const MAX_U32 = 0xffffffff;

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Nombre seguro dentro del ZIP: sin rutas absolutas, sin "..", sin caracteres de control. */
export function safeZipPath(path: string): string {
  return (
    path
      .replace(/\\/g, "/")
      .split("/")
      .map((part) =>
        part
          .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
          .replace(/^\.+$/, "")
          .trim()
          .slice(0, 120),
      )
      .filter(Boolean)
      .join("/") || "archivo"
  );
}

export function zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): ReadableStream<Uint8Array> {
  const central: Buffer[] = [];
  let offset = 0;
  let count = 0;
  const used = new Set<string>();
  const iterator = (Symbol.asyncIterator in entries ? entries[Symbol.asyncIterator]() : (entries as Iterable<ZipEntry>)[Symbol.iterator]()) as AsyncIterator<ZipEntry> | Iterator<ZipEntry>;

  const unique = (name: string) => {
    let n = safeZipPath(name);
    if (used.has(n)) {
      const dot = n.lastIndexOf(".");
      const [base, ext] = dot > n.lastIndexOf("/") ? [n.slice(0, dot), n.slice(dot)] : [n, ""];
      let i = 2;
      while (used.has(`${base} (${i})${ext}`)) i++;
      n = `${base} (${i})${ext}`;
    }
    used.add(n);
    return n;
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) {
        const cd = Buffer.concat(central);
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(count, 8);
        end.writeUInt16LE(count, 10);
        end.writeUInt32LE(cd.length, 12);
        end.writeUInt32LE(offset, 16);
        controller.enqueue(new Uint8Array(Buffer.concat([cd, end])));
        controller.close();
        return;
      }
      const entry = next.value;
      if (count >= 0xffff) throw new Error("Demasiados archivos para un ZIP clásico.");
      const name = Buffer.from(unique(entry.name), "utf8");
      const raw = typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : entry.data;
      const store = ALREADY_COMPRESSED.test(entry.name) || raw.length === 0;
      const body = store ? raw : deflateRawSync(raw, { level: 6 });
      const crc = crc32(raw) >>> 0;
      const { time, date } = dosDateTime(entry.date ?? new Date());
      if (offset + 30 + name.length + body.length > MAX_U32) throw new Error("El paquete supera 4 GB.");

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6);
      local.writeUInt16LE(store ? 0 : 8, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(raw.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(store ? 0 : 8, 10);
      cd.writeUInt16LE(time, 12);
      cd.writeUInt16LE(date, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(body.length, 20);
      cd.writeUInt32LE(raw.length, 24);
      cd.writeUInt16LE(name.length, 28);
      cd.writeUInt32LE(offset, 42);
      central.push(cd, name);

      offset += local.length + name.length + body.length;
      count++;
      controller.enqueue(new Uint8Array(Buffer.concat([local, name, body])));
    },
  });
}
