import type { AiPage } from "@/content/ai-pages";

const published = "2026-12-02";

/** Competitor comparison pages. Every competitor fact carries its source and date; nothing here is a NoSwipe result or a number about NoSwipe. */
export const vsPages: AiPage[] = [
  {
    path: "/vs/known",
    metaTitle: "NoSwipe vs Known: How They Differ",
    h1: "NoSwipe vs Known: two different AI dating tools",
    eyebrow: "Comparison",
    description: "NoSwipe vs Known, the voice-AI dating app: Known introduces you to people inside its own app, NoSwipe works your own Tinder, Hinge and Bumble accounts.",
    answer: "Known is its own dating app: you talk to its voice AI, it suggests people inside Known, and it helps set up the first date. NoSwipe works the other way round, swiping, chatting and scheduling dates for you on the Tinder, Hinge and Bumble accounts you already have, so you just show up.",
    publishedIso: published,
    sections: [
      {
        title: "The short version",
        paragraphs: ["Both use AI to get you from nothing to a first date with less admin. They differ in where the people come from and who does the work on the apps."],
        bullets: [
          "Known: a separate app with its own pool of people, voice-AI onboarding, and a short window to accept an introduction and agree a date.",
          "NoSwipe: no new pool. It works on your own Tinder, Hinge and Bumble accounts, swiping, chatting in your voice and scheduling the date."
        ]
      },
      {
        title: "What Known does, and where we got it",
        paragraphs: [
          "TechCrunch (19 December 2025) describes Known as a dating app that learns about you through a voice conversation instead of forms, suggests matches you can question through AI agents, and lets you tap interested on a profile. When two people match, they have 24 hours to accept the introduction and 24 hours to agree to a date. It also helps pick a restaurant and uses calendar integrations to find a time.",
          "On price, the same report says that in the beta phase Known charged $30 per successful date, and that the company was open to other pricing models. TechCrunch reports that Known raised $9.7 million. That is a December 2025 report, so check Known's own site for what it charges today."
        ]
      },
      {
        title: "Where Known may fit you better",
        paragraphs: [
          "If you would rather leave swipe apps behind and meet people through one service built around in-person dates, Known is designed for that. It also keeps you off the third-party-automation question entirely, because it is not acting on another app's account."
        ]
      },
      {
        title: "Where NoSwipe is different",
        paragraphs: [
          "NoSwipe is for people who want to keep using Tinder, Hinge and Bumble but not do the daily work. It fixes your profile first, then swipes, chats in your voice and schedules dates on your own accounts. You can read every chat, take over any chat or pause any app.",
          "The trade-off is real: Tinder, Hinge and Bumble restrict automated tools, so an account can be limited. Nobody can promise matches, replies or dates, and NoSwipe is in early access."
        ]
      }
    ],
    comparison: {
      title: "Known and NoSwipe side by side",
      intro: "Known facts are from TechCrunch, 19 December 2025. They may have changed.",
      columns: ["Known", "NoSwipe"],
      rows: [
        { label: "Where the people come from", cells: ["Inside the Known app.", "Your own Tinder, Hinge and Bumble accounts."] },
        { label: "Getting started", cells: ["A voice conversation with its AI.", "Tell NoSwipe who you want to meet and your dealbreakers."] },
        { label: "Who does the work", cells: ["Its AI suggests people; you tap interested, then accept and agree a date within set windows.", "NoSwipe swipes, chats in your voice and schedules the date."] },
        { label: "What it charged in beta", cells: ["$30 per successful date (TechCrunch, December 2025).", "The price is shown before you decide to pay."] },
        { label: "Account risk", cells: ["None from automation; it is its own app.", "Tinder, Hinge and Bumble restrict automated tools, so an account can be limited."] },
        { label: "Results", cells: ["Depend on the other person.", "Depend on the other person. Nobody can promise a match or a date."] }
      ]
    },
    faqs: [
      { question: "Is Known the same kind of product as NoSwipe?", answer: "No. Known is its own dating app with its own people. NoSwipe works on the Tinder, Hinge and Bumble accounts you already have." },
      { question: "How much does Known cost?", answer: "TechCrunch reported on 19 December 2025 that Known charged $30 per successful date in its beta. That may have changed, so check Known's own site." },
      { question: "Does NoSwipe need me to leave the apps I use?", answer: "No. It works on your own Tinder, Hinge and Bumble accounts, with your real photos." },
      { question: "Which one has less account risk?", answer: "Known, because it does not act on another app's account. Tinder, Hinge and Bumble restrict automated tools, so NoSwipe carries a risk that an account is limited." },
      { question: "Can either promise dates?", answer: "No. Another person has to say yes, so treat any promised result with caution." }
    ],
    related: [
      { href: "/ai-dating-assistant", label: "What is an AI dating assistant?" },
      { href: "/vs/sitch", label: "NoSwipe vs Sitch" },
      { href: "/best-ai-dating-assistant-2026", label: "Best AI dating assistant: what to look for" },
      { href: "/is-using-ai-on-dating-apps-allowed", label: "Is using AI on dating apps allowed?" },
      { href: "/terms", label: "Terms" }
    ]
  },
  {
    path: "/vs/sitch",
    metaTitle: "NoSwipe vs Sitch: How They Differ",
    h1: "NoSwipe vs Sitch: AI matchmaker or AI on your apps",
    eyebrow: "Comparison",
    description: "NoSwipe vs Sitch, the AI matchmaker: Sitch makes introductions from a questionnaire, NoSwipe swipes, chats and schedules dates on your own dating apps.",
    answer: "Sitch is an AI matchmaking service rather than a swipe app: you answer questions, it introduces you to compatible people and arranges the introduction once both sides are interested. NoSwipe swipes, chats and schedules dates for you on your own Tinder, Hinge and Bumble accounts, so you just show up.",
    publishedIso: published,
    sections: [
      {
        title: "The short version",
        paragraphs: ["Sitch plays matchmaker inside its own service. NoSwipe works the apps you already use. Both aim to cut the swiping and the back-and-forth."],
        bullets: [
          "Sitch: a questionnaire-led matchmaker; you pay for successful introductions.",
          "NoSwipe: your Tinder, Hinge and Bumble accounts, run for you, with every chat readable and a take-over button."
        ]
      },
      {
        title: "What Sitch does, and where we got it",
        paragraphs: [
          "Global Dating Insights (11 August 2025) describes Sitch as an AI matchmaking service rather than a swipe-based app. You answer detailed questions through a chatbot, the AI identifies compatible people, and once both sides show interest it arranges introductions in group chats. New accounts also go through manual review, including a selfie verification step.",
          "On price, the same article says the platform charges for successful introductions, with setup packs priced between $90 and $160. That is as of August 2025 and is out of date until checked, so see Sitch's own site for current pricing."
        ]
      },
      {
        title: "Where Sitch may fit you better",
        paragraphs: [
          "If you want a matchmaker-style introduction to someone who has also said yes, and would rather not run swipe apps at all, Sitch is built for that. It does not act on any other app's account, so it has no account-limit risk of that kind."
        ]
      },
      {
        title: "Where NoSwipe is different",
        paragraphs: [
          "NoSwipe keeps you on Tinder, Hinge and Bumble, where the people already are. It fixes your profile first, then swipes, chats in your voice and schedules dates on your own accounts. You can read every chat, take over any chat or pause any app.",
          "The trade-off: those apps restrict automated tools, so an account can be limited. Nobody can promise matches, replies or dates, and NoSwipe is in early access."
        ]
      }
    ],
    comparison: {
      title: "Sitch and NoSwipe side by side",
      intro: "Sitch facts are from Global Dating Insights, 11 August 2025. They may have changed.",
      columns: ["Sitch", "NoSwipe"],
      rows: [
        { label: "Where the people come from", cells: ["People in the Sitch service.", "Your own Tinder, Hinge and Bumble accounts."] },
        { label: "How you start", cells: ["Answer questions through a chatbot.", "Tell NoSwipe who you want to meet and your dealbreakers."] },
        { label: "How introductions happen", cells: ["Once both sides show interest, introductions are arranged in group chats.", "NoSwipe swipes, chats in your voice and schedules the date."] },
        { label: "What it charged", cells: ["Setup packs of $90 to $160 for successful introductions, as of August 2025.", "The price is shown before you decide to pay."] },
        { label: "Account risk", cells: ["None from automation; it is its own service.", "Tinder, Hinge and Bumble restrict automated tools, so an account can be limited."] },
        { label: "Results", cells: ["Depend on the other person.", "Depend on the other person. Nobody can promise a match or a date."] }
      ]
    },
    faqs: [
      { question: "Is Sitch the same kind of product as NoSwipe?", answer: "No. Sitch is an AI matchmaker with its own people. NoSwipe works on the Tinder, Hinge and Bumble accounts you already have." },
      { question: "How much does Sitch cost?", answer: "Global Dating Insights reported on 11 August 2025 that Sitch charged for successful introductions, with setup packs between $90 and $160. That is dated, so check Sitch's own site." },
      { question: "Do I keep my Tinder, Hinge and Bumble accounts with NoSwipe?", answer: "Yes. NoSwipe works on your own accounts, with your real photos." },
      { question: "Which one has less account risk?", answer: "Sitch, because it does not act on another app's account. Tinder, Hinge and Bumble restrict automated tools, so NoSwipe carries a risk that an account is limited." },
      { question: "Can either promise dates?", answer: "No. Another person has to say yes, so treat any promised result with caution." }
    ],
    related: [
      { href: "/ai-dating-assistant", label: "What is an AI dating assistant?" },
      { href: "/vs/known", label: "NoSwipe vs Known" },
      { href: "/ai-dating-concierge-vs-matchmaker", label: "Dating concierge vs matchmaker" },
      { href: "/best-ai-dating-assistant-2026", label: "Best AI dating assistant: what to look for" },
      { href: "/terms", label: "Terms" }
    ]
  }
];
