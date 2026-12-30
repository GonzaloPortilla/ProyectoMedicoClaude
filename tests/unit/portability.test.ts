import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { capsOf } from "@/server/persons/access";
import { safeZipPath, zipStream } from "@/server/portability/zip";

async function collect(s: ReadableStream<Uint8Array>) {
  const out: Uint8Array[] = [];
  const r = s.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    out.push(value);
  }
  return Buffer.concat(out);
}

describe("capacidades de un vínculo", () => {
  it("cualquier permiso implica ver; ninguno no da nada", () => {
    expect([...capsOf({ canView: false, canEdit: false, canShare: false, canManage: false })]).toEqual([]);
    expect([...capsOf({ canView: true, canEdit: false, canShare: false, canManage: false })]).toEqual(["view"]);
    expect([...capsOf({ canView: false, canEdit: true, canShare: false, canManage: false })].sort()).toEqual(["edit", "view"]);
    expect([...capsOf({ canView: true, canEdit: true, canShare: true, canManage: true })].sort()).toEqual(["edit", "manage", "share", "view"]);
  });
});

describe("ZIP por streaming", () => {
  it("genera un ZIP válido (CRC y tamaños) con nombres UTF-8 y duplicados desambiguados", async () => {
    const big = Buffer.alloc(200_000, "a");
    const buf = await collect(
      zipStream([
        { name: "LEEME.txt", data: "Tus datos son tuyos." },
        { name: "documentos/Año 2026/estudio ñ.pdf", data: Buffer.from("%PDF-1.4 demo") },
        { name: "documentos/Año 2026/estudio ñ.pdf", data: Buffer.from("otra versión") },
        { name: "foto.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) },
        { name: "grande.txt", data: big },
        { name: "vacio.txt", data: "" },
      ]),
    );
    expect(buf.length).toBeLessThan(big.length); // comprime
    const dir = mkdtempSync(path.join(tmpdir(), "zip-"));
    const f = path.join(dir, "t.zip");
    writeFileSync(f, buf);
    const out = JSON.parse(execFileSync("python3", ["-I", "-c", "import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({'bad':z.testzip(),'names':z.namelist(),'size':z.getinfo('grande.txt').file_size}))", f]).toString());
    expect(out.bad).toBeNull();
    expect(out.names).toEqual(["LEEME.txt", "documentos/Año 2026/estudio ñ.pdf", "documentos/Año 2026/estudio ñ (2).pdf", "foto.jpg", "grande.txt", "vacio.txt"]);
    expect(out.size).toBe(200_000);
  });
  it("las rutas se sanean (sin .., absolutas ni caracteres de control)", () => {
    expect(safeZipPath("../../secreto")).toBe("secreto");
    expect(safeZipPath("a/./b/../c")).toBe("a/b/c");
    expect(safeZipPath("nombre\u0000raro?.pdf")).toBe("nombreraro.pdf");
    expect(safeZipPath("")).toBe("archivo");
  });
});
