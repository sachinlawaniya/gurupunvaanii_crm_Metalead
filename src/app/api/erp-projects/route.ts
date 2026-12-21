import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";

const DEFAULT_PROJECTS = [
  "Guru Punvaanii EKA",
  "Guru Punvaanii Eureka",
  "Guru Punvaanii Elegance",
  "Guru Punvaanii Ernika",
  "Guru Punvaanii Exotica",
  "Guru Punvaanii Elanza",
];

const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(120),
});

async function ensureDefaultProjects() {
  const count = await prisma.erpProject.count();
  if (count === 0) {
    await prisma.erpProject.createMany({
      data: DEFAULT_PROJECTS.map((name) => ({ name })),
      skipDuplicates: true,
    });
  }
}

export async function GET() {
  try {
    await ensureDefaultProjects();
    const projects = await prisma.erpProject.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({ projects });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load projects";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = createProjectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid project name" },
        { status: 400 }
      );
    }

    const project = await prisma.erpProject.upsert({
      where: { name: parsed.data.name },
      create: { name: parsed.data.name, isActive: true },
      update: { isActive: true },
    });

    return NextResponse.json({ project });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to add project";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    await prisma.erpProject.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete project";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
