import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('Senseapp@123', 12);

  // 1. System Settings
  await prisma.systemSetting.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      companyName: 'Senseapp Technology Pvt. Ltd.',
      officialEmail: 'admin@senseapp.in',
      contactNumber: '8807282628',
      officeAddress: 'Chennai, Tamil Nadu, India',
      logoPath: '/storage/uploads/branding/senseapp-logo.png',
      authorizedSignatory: 'Director, Senseapp Technology Pvt. Ltd.',
      signatoryTitle: 'Authorized Signatory',
      emailProvider: 'SMTP',
      duplicateLeadWindowDays: 30,
    },
  });

  // 2. Admin User
  await prisma.user.upsert({
    where: { email: 'admin@senseapp.in' },
    update: {},
    create: {
      name: 'Senseapp Admin',
      email: 'admin@senseapp.in',
      passwordHash,
      role: UserRole.ADMIN,
      phone: '+91 98765 43210',
      isActive: true,
    },
  });

  // 3. Initial Single Telecaller
  await prisma.user.upsert({
    where: { email: 'telecaller@senseapp.in' },
    update: {},
    create: {
      name: 'Priya Sharma (Telecaller)',
      email: 'telecaller@senseapp.in',
      passwordHash,
      role: UserRole.TELECALLER,
      phone: '+91 98765 43211',
      isActive: true,
    },
  });

  // 4. Trainer 1 & Trainer 2
  const t1User = await prisma.user.upsert({
    where: { email: 'trainer1@senseapp.in' },
    update: {},
    create: {
      name: 'Arjun Menon',
      email: 'trainer1@senseapp.in',
      passwordHash,
      role: UserRole.TRAINER,
      phone: '+91 98765 43212',
      isActive: true,
    },
  });

  await prisma.trainer.upsert({
    where: { userId: t1User.id },
    update: {},
    create: {
      userId: t1User.id,
      name: 'Arjun Menon',
      email: 'trainer1@senseapp.in',
      phone: '+91 98765 43212',
      specialization: 'Full Stack Java & Spring Boot',
      bio: 'Senior Java Architect with 8+ years of enterprise backend and React experience.',
      meetLink: 'https://meet.google.com/senseapp-java-01',
      isActive: true,
    },
  });

  const t2User = await prisma.user.upsert({
    where: { email: 'trainer2@senseapp.in' },
    update: {},
    create: {
      name: 'Neha Kulkarni',
      email: 'trainer2@senseapp.in',
      passwordHash,
      role: UserRole.TRAINER,
      phone: '+91 98765 43213',
      isActive: true,
    },
  });

  await prisma.trainer.upsert({
    where: { userId: t2User.id },
    update: {},
    create: {
      userId: t2User.id,
      name: 'Neha Kulkarni',
      email: 'trainer2@senseapp.in',
      phone: '+91 98765 43213',
      specialization: 'Generative AI & LLM Engineering',
      bio: 'AI Engineer specializing in LLMs, RAG pipelines, Prompt Engineering, and Python AI apps.',
      meetLink: 'https://meet.google.com/senseapp-genai-02',
      isActive: true,
    },
  });

  // 5. Initial Courses
  await prisma.course.upsert({
    where: { slug: 'full-stack-java-developer-internship' },
    update: {},
    create: {
      code: 'FSJD-30',
      name: 'Full Stack Java Developer Internship',
      slug: 'full-stack-java-developer-internship',
      description:
        'Master Core Java, Spring Boot, REST APIs, PostgreSQL, and React.js in an intensive 30-day live online internship guided by industry mentors.',
      highlights: [
        '30 Days Live Online Training via Google Meet',
        'Spring Boot + REST API + Database Architecture',
        'Modern React & TypeScript Frontend Integration',
        'Verified Internship Offer Letter & Completion Certificate',
      ],
      durationDays: 30,
      trainingMode: 'Online',
      platform: 'Google Meet',
      currentFee: 4999,
      isActive: true,
    },
  });

  await prisma.course.upsert({
    where: { slug: 'generative-ai-internship' },
    update: {},
    create: {
      code: 'GENAI-30',
      name: 'Generative AI Internship',
      slug: 'generative-ai-internship',
      description:
        'Learn Prompt Engineering, LLM APIs, Retrieval-Augmented Generation (RAG), AI Agents, and full-stack AI app deployment in 30 days.',
      highlights: [
        '30 Days Live Online Training via Google Meet',
        'Hands-on LLM, RAG & Vector Database Workflows',
        'AI Agentic Systems & API Integration',
        'Verified Internship Offer Letter & Completion Certificate',
      ],
      durationDays: 30,
      trainingMode: 'Online',
      platform: 'Google Meet',
      currentFee: 5999,
      isActive: true,
    },
  });

  console.log('Seed completed successfully.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
