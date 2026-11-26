import type { EntityKey, Scene } from '@signbridge/shared';
import type { LlmClient, LlmReasoning, ReasoningRequest } from '../../types';

/**
 * 确定性离线规则引擎。两个用途：
 * 1) 没有配置 LLM / LLM 超时时的兜底，保证断网也能完整演示；
 * 2) 单元测试的默认 provider，CI 不依赖网络。
 *
 * 它输出的是"规则算出来的候选"，不是随机文本，所以测试可以断言具体内容。
 */

function firstString(v: unknown): string | null {
  if (typeof v === 'string' && v.length > 0) return v;
  if (Array.isArray(v) && typeof v[0] === 'string' && v[0].length > 0) return v[0];
  return null;
}

interface Draft {
  candidates: Array<{ meaning: string; evidenceIds: string[] }>;
  intent: string;
  missingSlots: EntityKey[];
}

function hospital(glosses: string[], dept: string | null): Draft | null {
  const has = (w: string) => glosses.includes(w);

  if (has('在哪里') || has('找')) {
    const list: Array<{ meaning: string; evidenceIds: string[] }> = [];
    if (dept) list.push({ meaning: `请问${dept}在哪里？`, evidenceIds: ['hosp_dept_01'] });
    list.push({ meaning: '请问药房在哪里？', evidenceIds: ['hosp_pharm_01'] });
    list.push({ meaning: '请问挂号处在哪里？', evidenceIds: ['hosp_reg_01'] });
    return {
      candidates: list.slice(0, 3),
      intent: 'ask_location',
      missingSlots: dept ? [] : ['place'],
    };
  }

  if (has('挂号')) {
    return dept
      ? {
          candidates: [{ meaning: `我想挂${dept}的号。`, evidenceIds: ['hosp_reg_01'] }],
          intent: 'register_at_hospital',
          missingSlots: [],
        }
      : {
          candidates: [
            { meaning: '我想挂号。', evidenceIds: ['hosp_reg_01'] },
            { meaning: '请问挂号处在哪里？', evidenceIds: ['hosp_reg_01'] },
          ],
          intent: 'register_at_hospital',
          missingSlots: ['department'],
        };
  }

  if (has('药')) {
    return {
      candidates: [
        { meaning: '我要取药。', evidenceIds: ['hosp_pharm_01'] },
        { meaning: '这个药怎么吃？', evidenceIds: ['hosp_pharm_01'] },
      ],
      intent: 'get_medicine',
      missingSlots: [],
    };
  }

  if (has('医院')) {
    return {
      candidates: [{ meaning: '我想去医院。', evidenceIds: ['hosp_reg_01'] }],
      intent: 'go_to_hospital',
      missingSlots: [],
    };
  }

  if (has('内科')) {
    return {
      candidates: [{ meaning: '我想看内科。', evidenceIds: ['hosp_dept_01'] }],
      intent: 'visit_department',
      missingSlots: [],
    };
  }

  if (has('头疼') || has('发烧')) {
    const parts: string[] = [];
    if (has('头疼')) parts.push('头疼');
    if (has('发烧')) parts.push('有点发烧');
    return {
      candidates: [{ meaning: `我${parts.join('，还')}。`, evidenceIds: ['hosp_symptom_01'] }],
      intent: 'describe_symptom',
      missingSlots: [],
    };
  }

  if (has('厕所')) {
    return {
      candidates: [{ meaning: '请问卫生间在哪里？', evidenceIds: ['hosp_toilet_01'] }],
      intent: 'ask_location',
      missingSlots: [],
    };
  }

  if (has('多少钱')) {
    return {
      candidates: [{ meaning: '请问一共多少钱？', evidenceIds: ['hosp_pay_01'] }],
      intent: 'ask_price',
      missingSlots: [],
    };
  }

  if (has('医生')) {
    return {
      candidates: [{ meaning: '我想找医生。', evidenceIds: [] }],
      intent: 'visit_doctor',
      missingSlots: [],
    };
  }

  if (has('帮忙')) {
    return {
      candidates: [{ meaning: '麻烦帮我一下。', evidenceIds: ['hosp_help_01'] }],
      intent: 'request_help',
      missingSlots: [],
    };
  }

  if (has('等一下')) {
    return {
      candidates: [{ meaning: '请等一下。', evidenceIds: [] }],
      intent: 'request_wait',
      missingSlots: [],
    };
  }

  if (has('谢谢')) {
    return { candidates: [{ meaning: '谢谢。', evidenceIds: [] }], intent: 'thank', missingSlots: [] };
  }

  return null;
}

function campus(glosses: string[]): Draft | null {
  const has = (w: string) => glosses.includes(w);

  if (has('在哪里')) {
    return {
      candidates: [
        { meaning: '请问教学楼在哪里？', evidenceIds: ['camp_class_01'] },
        { meaning: '请问图书馆在哪里？', evidenceIds: ['camp_lib_01'] },
      ],
      intent: 'ask_location',
      missingSlots: ['place'],
    };
  }

  if (has('图书馆')) {
    return {
      candidates: [{ meaning: '我想去图书馆。', evidenceIds: ['camp_lib_01'] }],
      intent: 'go_to_library',
      missingSlots: [],
    };
  }

  if (has('几点')) {
    return {
      candidates: [{ meaning: '请问几点上课？', evidenceIds: ['camp_course_01'] }],
      intent: 'ask_time',
      missingSlots: ['time'],
    };
  }

  if (has('老师')) {
    return {
      candidates: [{ meaning: '我想找老师。', evidenceIds: ['camp_teacher_01'] }],
      intent: 'find_teacher',
      missingSlots: [],
    };
  }

  if (has('教室') || has('找')) {
    return {
      candidates: [{ meaning: '我在找教室。', evidenceIds: ['camp_class_01'] }],
      intent: 'find_classroom',
      missingSlots: [],
    };
  }

  if (has('宿舍')) {
    return {
      candidates: [{ meaning: '请问宿舍楼在哪里？', evidenceIds: ['camp_dorm_01'] }],
      intent: 'ask_location',
      missingSlots: [],
    };
  }

  if (has('食堂')) {
    return {
      candidates: [{ meaning: '请问食堂在哪里？', evidenceIds: ['camp_canteen_01'] }],
      intent: 'ask_location',
      missingSlots: [],
    };
  }

  if (has('课程') || has('上课')) {
    return {
      candidates: [{ meaning: '我今天有课。', evidenceIds: ['camp_course_01'] }],
      intent: 'go_to_class',
      missingSlots: [],
    };
  }

  if (has('电话')) {
    return {
      candidates: [{ meaning: '可以留个电话吗？', evidenceIds: ['camp_phone_01'] }],
      intent: 'exchange_contact',
      missingSlots: [],
    };
  }

  if (has('帮忙')) {
    return {
      candidates: [{ meaning: '麻烦帮我一下。', evidenceIds: ['camp_office_01'] }],
      intent: 'request_help',
      missingSlots: [],
    };
  }

  if (has('谢谢')) {
    return { candidates: [{ meaning: '谢谢。', evidenceIds: [] }], intent: 'thank', missingSlots: [] };
  }

  return null;
}


function greeting(glosses: string[]): Draft | null {
  const has = (w: string) => glosses.includes(w);

  if (has('早上好')) {
    return {
      candidates: [{ meaning: '早上好。', evidenceIds: ['greet_time_01'] }],
      intent: 'greet_morning',
      missingSlots: [],
    };
  }
  if (has('大家好')) {
    return {
      candidates: [{ meaning: '大家好。', evidenceIds: ['greet_group_01'] }],
      intent: 'greet_group',
      missingSlots: [],
    };
  }
  if (has('你们好')) {
    return {
      candidates: [{ meaning: '你们好。', evidenceIds: ['greet_group_01'] }],
      intent: 'greet_group',
      missingSlots: [],
    };
  }
  if (has('你好')) {
    return {
      candidates: [{ meaning: '你好。', evidenceIds: ['greet_hello_01'] }],
      intent: 'greet',
      missingSlots: [],
    };
  }
  if (has('爱') && has('你')) {
    return {
      candidates: [{ meaning: '我爱你。', evidenceIds: ['greet_emotion_01'] }],
      intent: 'express_love',
      missingSlots: [],
    };
  }
  if (has('我') && has('爱')) {
    return {
      candidates: [{ meaning: '我很喜欢这个。', evidenceIds: ['greet_emotion_01'] }],
      intent: 'express_like',
      missingSlots: [],
    };
  }
  if (has('我') && has('来')) {
    return {
      candidates: [{ meaning: '我来了。', evidenceIds: ['greet_hello_01'] }],
      intent: 'i_am_coming',
      missingSlots: [],
    };
  }
  if (has('我') && has('去')) {
    return {
      candidates: [{ meaning: '我这就去。', evidenceIds: ['greet_hello_01'] }],
      intent: 'i_am_going',
      missingSlots: [],
    };
  }
  if (has('来')) {
    return {
      candidates: [{ meaning: '过来吧。', evidenceIds: [] }],
      intent: 'come_here',
      missingSlots: [],
    };
  }
  if (has('去')) {
    return {
      candidates: [{ meaning: '我去了。', evidenceIds: [] }],
      intent: 'go_away',
      missingSlots: [],
    };
  }
  if (has('我')) {
    return {
      candidates: [{ meaning: '我在这儿。', evidenceIds: [] }],
      intent: 'self_reference',
      missingSlots: [],
    };
  }
  if (has('你')) {
    return {
      candidates: [{ meaning: '是你呀。', evidenceIds: [] }],
      intent: 'address_you',
      missingSlots: [],
    };
  }
  if (has('爱')) {
    return {
      candidates: [{ meaning: '我很喜欢。', evidenceIds: ['greet_emotion_01'] }],
      intent: 'express_like',
      missingSlots: [],
    };
  }

  return null;
}

const STOPWORDS = [
  '我想',
  '我要',
  '请问',
  '帮我',
  '帮忙',
  '麻烦',
  '我们',
  '你们',
  '可以',
  '一下',
  '去',
  '到',
  '给',
  '我',
  '你',
  '他',
  '她',
  '想',
  '要',
  '请',
  '吗',
  '呢',
  '了',
  '的',
  '看',
];

function extractConcepts(text: string, vocabulary: string[]): { concepts: string[]; left: string[] } {
  const clean = text.replace(/[，。！？、,.!?~～\s]/g, '');
  const dict = [...vocabulary].sort((a, b) => b.length - a.length);
  const concepts: string[] = [];
  const leftovers: string[] = [];
  let buf = '';
  let i = 0;

  while (i < clean.length) {
    const hit = dict.find((w) => clean.startsWith(w, i));
    if (hit) {
      if (buf) leftovers.push(buf);
      buf = '';
      concepts.push(hit);
      i += hit.length;
    } else {
      buf += clean[i];
      i += 1;
    }
  }
  if (buf) leftovers.push(buf);

  const meaningful = leftovers
    .map((seg) => {
      let s = seg;
      for (const stop of STOPWORDS) s = s.split(stop).join('');
      return s;
    })
    .filter((s) => s.length >= 2);

  return { concepts, left: Array.from(new Set(meaningful)) };
}

function intentFromConcepts(concepts: string[], scene: Scene): string {
  if (concepts.includes('挂号')) return 'register_at_hospital';
  if (concepts.includes('图书馆')) return 'go_to_library';
  if (concepts.includes('上课') || concepts.includes('课程')) return 'go_to_class';
  if (concepts.includes('药')) return 'get_medicine';
  if (concepts.includes('医院')) return 'go_to_hospital';
  return scene === 'hospital' ? 'express_need' : 'express_intent';
}

export function createMockProvider(): LlmClient {
  return {
    info() {
      return { provider: 'mock', model: 'rule-table-v1', configured: true };
    },

    async reason(req: ReasoningRequest): Promise<LlmReasoning> {
      if (req.task === 'text2sign') {
        const vocabulary = req.assetVocabulary.map((v) => v.concept);
        const { concepts, left } = extractConcepts(req.text ?? '', vocabulary);
        return {
          candidates: [],
          intent: intentFromConcepts(concepts, req.scene),
          entities: {},
          missingSlots: [],
          reply: null,
          concepts: [...concepts, ...left],
          degradation: { llm: 'mock', note: '离线规则' },
        };
      }

      const glosses = req.glosses.map((g) => g.gloss);
      if (req.scene === 'general') {
        const reply = glosses.join('');
        return {
          candidates: [{ meaning: reply, evidenceIds: [] }], intent: 'express_intent',
          entities: {}, missingSlots: [], reply, degradation: { llm: 'mock' },
        };
      }
      const dept = firstString(req.context.entities.department);
      const draft =
        req.scene === 'hospital'
          ? hospital(glosses, dept)
          : req.scene === 'campus'
            ? campus(glosses)
            : greeting(glosses);

      if (draft) {
        return {
          candidates: draft.candidates,
          intent: draft.intent,
          entities: {},
          missingSlots: draft.missingSlots,
          reply: draft.candidates[0]?.meaning ?? null,
          degradation: { llm: 'mock', note: '离线规则' },
        };
      }

      const fallback = `我想说：${glosses.join('、') || '（没有识别到词）'}。`;
      return {
        candidates: [{ meaning: fallback, evidenceIds: [] }],
        intent: 'express_intent',
        entities: {},
        missingSlots: [],
        reply: fallback,
        degradation: { llm: 'mock', note: '离线规则' },
      };
    },
  };
}
