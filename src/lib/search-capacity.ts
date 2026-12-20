const pair = /(?<!\d)(4|6|8|12|16|18|24|32|36|48|64|96|128)\s*(?:gb?)?\s*\+\s*(?:(64|128|256|512|1024|2048|4096)\s*(?:gb?)?|([124])\s*tb?)\b/i;
const memory = /(?:(?:运行|统一)?内存\s*(?:至少|最低|不低于)?\s*(\d{1,3})\s*gb?\b|(?:至少|最低|不低于)?\s*(?<!\d)(\d{1,3})\s*gb?\s*(?:的)?\s*(?:运行|统一)?内存)/i;
const storage = /(?:(?:存储|硬盘)\s*)?(?:(?:至少|最低|不低于)\s*)?(?<!\d)(?:(32|64|128|256|512|1024|2048|4096)\s*gb?|([124])\s*tb?)\b(?:\s*(?:的)?\s*(?:存储|硬盘))?/i;

export function searchCapacity(text: string) {
  const config = text.match(pair);
  if (config) return {
    memoryGB: Number(config[1]), storageGB: Number(config[2]) || Number(config[3]) * 1024,
    remaining: text.replace(pair, ""),
  };
  const ram = text.match(memory);
  const remaining = text.replace(memory, "");
  const disk = remaining.match(storage);
  return {
    memoryGB: ram ? Number(ram[1] ?? ram[2]) : undefined,
    storageGB: disk ? Number(disk[1]) || Number(disk[2]) * 1024 : undefined,
    remaining: remaining.replace(storage, ""),
  };
}

export function removeCapacity(text: string, key: "memoryGB" | "storageGB", value: number) {
  const parsed = searchCapacity(text);
  if (parsed[key] !== value) return text;
  if (pair.test(text)) {
    return text.replace(pair, key === "memoryGB" ? parsed.storageGB + "GB 存储" : parsed.memoryGB + "GB 内存");
  }
  return text.replace(key === "memoryGB" ? memory : storage, "");
}
