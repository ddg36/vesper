// A text's weight for a model, estimated locally (Aurora's formula): about
// 4 characters per token, CJK characters and code symbols weigh more.
export interface Estimate { chars: number; words: number; tokens: number; base: number; cjk: number; code: number }

export function estimate(text: string): Estimate {
  const chars = [...text].length;
  const words = (text.match(/\S+/g) ?? []).length;
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const code = (text.match(/[{}()[\];=<>]/g) ?? []).length;
  const base = Math.ceil(chars / 4);
  return { chars, words, tokens: Math.ceil(chars / 4 + cjk * 0.5 + code * 0.2), base, cjk, code };
}

/** Context windows to compare against, in tokens. */
export const WINDOWS = [8_192, 32_768, 131_072, 1_000_000];
