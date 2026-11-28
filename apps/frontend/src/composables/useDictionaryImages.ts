import { ref } from 'vue';
import { api } from '@/services/api';

export interface GlossImage {
  src: string;
  label: string;
}

/** 词库里的线描图统一走网关的本地路由 */
export function dictionaryImageUrl(path: string | null): string | null {
  if (!path) return null;
  const file = path.split('/').pop();
  return file ? `/api/sign-dictionary/image/${encodeURIComponent(file)}` : null;
}

const images = ref<Record<string, GlossImage[]>>({});
let pending: Promise<void> | null = null;

/**
 * 词库线描图作为全局单例加载一次：识别出「医院」时，
 * 气泡里就能配上这个词的图，而不是只有一行字。
 * 词库不可用就静默降级，不影响翻译主流程。
 */
export function useDictionaryImages() {
  function load(): Promise<void> {
    if (pending) return pending;
    pending = (async () => {
      try {
        const res = await api.signDictionaryIndex();
        const map: Record<string, GlossImage[]> = {};
        const components: Record<string, GlossImage[]> = {};
        for (const item of res.items) {
          if (item.composedFrom?.length) {
            const parts: GlossImage[] = [];
            for (const part of item.composedFrom) {
              const src = dictionaryImageUrl(part.imagePath);
              if (src) {
                const picture = { src, label: part.gloss };
                parts.push(picture);
                components[part.gloss] ??= [picture];
              }
            }
            if (parts.length) map[item.gloss] = parts;
          } else {
            const src = dictionaryImageUrl(item.imagePath);
            if (src) map[item.gloss] = [{ src, label: item.gloss }];
          }
        }
        images.value = { ...components, ...map };
      } catch {
        /* 静默降级 */
      }
    })();
    return pending;
  }

  return { images, load };
}
