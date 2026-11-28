import type { SignDictionaryAction } from '@signbridge/shared';
import type { SignDictionaryRecord } from '../data/loadData';

export interface DictionaryPlan {
  actions: SignDictionaryAction[];
  unmatched: string[];
}

interface DictionaryTerm {
  entry: SignDictionaryRecord;
  term: string;
  fromComponent: boolean;
}

const IGNORED_CHARACTERS = /[\s，。！？、,.!?；;：:"'“”‘’（）()【】\[\]{}]/u;

export function indexDictionaryTerms(dictionary: SignDictionaryRecord[]): Map<string, DictionaryTerm> {
  const terms = new Map<string, DictionaryTerm>();
  for (const entry of dictionary) {
    for (const term of [entry.gloss, ...entry.aliases]) {
      if (term && !terms.has(term)) terms.set(term, { entry, term, fromComponent: false });
    }
  }
  // 同名组成词沿用独立词条的动作图、动作说明及消歧规则。
  for (const entry of dictionary) {
    for (const { gloss: term } of entry.composedFrom ?? []) {
      if (term && !terms.has(term)) terms.set(term, { entry, term, fromComponent: true });
    }
  }
  return terms;
}

export function createDictionaryAction(
  entry: SignDictionaryRecord,
  matchedText: string,
  sequence: number,
  fromComponent: boolean,
): SignDictionaryAction {
  const component = fromComponent
    ? entry.composedFrom?.find((part) => part.gloss === matchedText)
    : undefined;
  if (component) {
    return {
      gloss: component.gloss,
      sequence,
      matchedText,
      dictionaryLabel: component.dictionaryLabel,
      actionDescription: component.actionDescription,
      actionPhases: [component.actionDescription],
      imagePath: component.imagePath,
      composedFrom: null,
      matchType: 'component',
      signerVerified: entry.signerVerified,
      reviewNote: entry.reviewNote,
      normalizationNote: `此动作取自词库复合词“${entry.gloss}”中的组成词“${matchedText}”。`,
    };
  }

  const normalizationNote = fromComponent && matchedText !== entry.gloss
    ? `词库以“${entry.gloss}”收录，此处匹配到组成词“${matchedText}”。`
    : undefined;

  return {
    gloss: entry.gloss,
    sequence,
    matchedText,
    dictionaryLabel: entry.dictionaryLabel,
    actionDescription: entry.actionDescription ?? '',
    actionPhases: entry.actionPhases,
    imagePath: entry.imagePath,
    composedFrom: entry.composedFrom,
    matchType: entry.matchType,
    signerVerified: entry.signerVerified,
    reviewNote: entry.reviewNote,
    ...(normalizationNote ? { normalizationNote } : {}),
  };
}

export function planDictionarySequence(
  text: string,
  dictionary: SignDictionaryRecord[],
): DictionaryPlan {
  const characters = Array.from(text).filter((character) => !IGNORED_CHARACTERS.test(character));
  const terms = [...indexDictionaryTerms(dictionary).values()].sort((left, right) => right.term.length - left.term.length);
  const actions: SignDictionaryAction[] = [];
  const unmatched: string[] = [];
  let unmatchedBuffer = '';

  for (let index = 0; index < characters.length;) {
    const remaining = characters.slice(index).join('');
    const hit = terms.find((candidate) => remaining.startsWith(candidate.term));
    if (hit) {
      if (unmatchedBuffer) {
        unmatched.push(unmatchedBuffer);
        unmatchedBuffer = '';
      }
      actions.push(createDictionaryAction(hit.entry, hit.term, actions.length + 1, hit.fromComponent));
      index += Array.from(hit.term).length;
      continue;
    }

    unmatchedBuffer += characters[index];
    index += 1;
  }

  if (unmatchedBuffer) unmatched.push(unmatchedBuffer);
  return { actions, unmatched: Array.from(new Set(unmatched)) };
}
