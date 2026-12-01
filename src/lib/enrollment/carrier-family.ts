// Gộp các lựa chọn Carrier về hãng gốc + sản phẩm (plan/network) để vẽ biểu đồ.
// Danh sách carrier trong portal trộn hai tầng: "Ambetter EPO" và "Ambetter HMO"
// thật ra là một hãng (Ambetter) với hai loại network. Chỉ đổi cách nhóm trên
// biểu đồ — không sửa option trong DB.
//
// Đối chiếu nguồn công khai (2026-12-01):
// - Ambetter, Oscar: bán cả EPO và HMO trên Marketplace Texas.
// - BCBS Texas: Blue Advantage HMO (toàn bang) và MyBlue Health (HMO theo quận).
// - Community Health Choice (CHC): dòng Select / Ultra Select / Premier; "019" là mã plan
//   (vd. Ultra Select Silver 019).
// - UnitedHealthcare: plan thường và UHC-Sanitas (network hẹp quanh Sanitas Medical Centers).
// - Healthspring là tên Medicare của Cigna.

export type CarrierFamily = { family: string; product: string | null };

/** Sản phẩm của nhãn đúng bằng tên hãng (vd. "BCBS", "UHC"), khi hãng đó có sản phẩm khác. */
export const BASE_PRODUCT = "Unspecified";

const NETWORK_SUFFIX = /\s+(HMO|EPO|PPO|POS)$/i;

/** Hãng có nhiều sản phẩm mà tên sản phẩm không phải HMO/EPO/PPO. */
const FAMILY_ALIASES: { prefix: RegExp; family: string; products?: Record<string, string> }[] = [
  { prefix: /^(bcbs|blue cross( blue shield)?)\b/i, family: "BCBS", products: { advantage: "Blue Advantage", myblue: "MyBlue Health" } },
  { prefix: /^(chc|community health choice)\b/i, family: "Community Health Choice" },
  { prefix: /^(uhc|unitedhealthcare|united healthcare)\b/i, family: "UnitedHealthcare" },
  { prefix: /^(healthspring|cigna)\b/i, family: "Cigna Healthspring" },
];

export function carrierFamily(label: string): CarrierFamily {
  const clean = label.trim().replace(/\s+/g, " ");
  for (const alias of FAMILY_ALIASES) {
    const match = alias.prefix.exec(clean);
    if (!match) continue;
    const rest = clean.slice(match[0].length).replace(/^[\s/–-]+/, "").trim();
    // "Healthspring/Cigna" chỉ là hai tên của một hãng, không phải sản phẩm.
    if (!rest || FAMILY_ALIASES.some((other) => other.family === alias.family && other.prefix.test(rest))) {
      return { family: alias.family, product: BASE_PRODUCT };
    }
    const product = alias.products?.[rest.toLowerCase()] ?? (/^\d+$/.test(rest) ? `Plan ${rest}` : rest);
    return { family: alias.family, product };
  }
  const network = NETWORK_SUFFIX.exec(clean);
  if (network) return { family: clean.slice(0, network.index).trim(), product: network[1].toUpperCase() };
  return { family: clean, product: null };
}
