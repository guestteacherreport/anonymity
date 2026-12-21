import OpenAI from "openai";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/apiAuth";
import { getOpenAIModel } from "@/lib/openaiModel";

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.response) return auth.response;

    const openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });

    const response =
      await openai.chat.completions.create({
        model: getOpenAIModel(),

        messages: [
          {
            role: "user",
            content: "Say hello",
          },
        ],
      });

    return NextResponse.json({
      success: true,
      data:
        response.choices[0].message.content,
    });
  } catch (error: any) {
    console.log(error);

    return NextResponse.json({
      success: false,
      error: error.message,
    });
  }
}