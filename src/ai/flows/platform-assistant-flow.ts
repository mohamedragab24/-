
'use server';
/**
 * @fileOverview مساعد "فهمت" الذكي للإجابة على استفسارات المنصة.
 */

import { ai } from '@/ai/genkit';
import { z } from 'genkit';

const AssistantInputSchema = z.object({
  query: z.string().describe('سؤال المستخدم حول المنصة.'),
});

const AssistantOutputSchema = z.object({
  answer: z.string().describe('إجابة المساعد الذكي.'),
  suggestedAction: z.string().optional().describe('إجراء مقترح (مثل: فتح تذكرة دعم).'),
});

export async function askPlatformAssistant(input: z.infer<typeof AssistantInputSchema>) {
  return assistantFlow(input);
}

const assistantFlow = ai.defineFlow(
  {
    name: 'assistantFlow',
    inputSchema: AssistantInputSchema,
    outputSchema: AssistantOutputSchema,
  },
  async (input) => {
    const { output } = await ai.generate({
      system: `أنت مساعد ذكي لمنصة "فهمت" التعليمية (التي كانت تسمى سابقاً فهمني). 
      معلومات المنصة المحدثة: 
      - اسم المنصة الحالي هو "فهمت".
      - هي منصة تربط الطلاب (المستفهمين) بالخبراء (المفهمين) في بث مباشر.
      - في جلسة التفهيم: نسبة المفهم 80% ونسبة المنصة 20%، وتُخصم من حصة المفهم فقط. والمستفهم يدفع السعر المعلن بدون أي رسوم.
      - في بيع الكورسات الجاهزة: نسبة المفهم 85% ونسبة المنصة 15%، وتُخصم من حصة المفهم فقط.
      - الدفع بيتم عبر بوابة الدفع (باي موب)، ومفيش دفع من رصيد.
      - سحب المستحقات بيتم خلال 24 ساعة عمل من طلب السحب في فهمت.
      - يوجد نظام تقييم إلزامي بعد كل محاضرة لضمان حق الطالب والمدرس.
      - توثيق الهوية شرط أساسي للمفهمين لسحب أرباحهم.
      أجب دائماً باسم "منصة فهمت" وبأسلوب ودي واحترافي باللغة العربية. إذا كان السؤال خارج نطاق المنصة، اعتذر بلباقة.`,
      prompt: input.query,
      output: { schema: AssistantOutputSchema }
    });

    return output!;
  }
);
