#!/usr/bin/env node
/**
 * UserPromptSubmit: stop sensitive identifiers (CPF, card numbers, Pluggy secrets)
 * from entering the conversation by accident. The prompt is blocked and the user
 * sees why; nothing is logged.
 */
import { containsCardNumber, readInput, respond } from "./lib.mjs";

const { prompt = "" } = await readInput();

const findings = [];
if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(prompt)) findings.push("CPF");
if (containsCardNumber(prompt)) findings.push("número de cartão");
if (/PLUGGY_CLIENT_SECRET\s*=\s*\S{8,}/.test(prompt)) findings.push("client secret da Pluggy");

if (findings.length) {
  respond({
    decision: "block",
    reason: `Seu prompt parece conter ${[...new Set(findings)].join(", ")}. Remova antes de enviar — o agente não precisa desses dados (o app já os tem localmente).`,
  });
}
respond({});
