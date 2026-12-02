import Prism from "prismjs/components/prism-core.js";
import "prismjs/components/prism-sql.js";

Prism.manual = true;

const tokenClasses = new Map([
  ["keyword", "sx-token-keyword"],
  ["function", "sx-token-keyword"],
  ["string", "sx-token-string"],
  ["number", "sx-token-literal"],
  ["boolean", "sx-token-literal"],
  ["comment", "sx-token-comment"],
]);

function appendTokens(parent, tokens) {
  for (const token of tokens) {
    if (typeof token === "string") {
      parent.append(token);
      continue;
    }
    const className = tokenClasses.get(token.type);
    const target = className ? parent.ownerDocument.createElement("span") : parent;
    if (Array.isArray(token.content)) appendTokens(target, token.content);
    else target.append(token.content);
    if (className) {
      target.className = className;
      parent.append(target);
    }
  }
}

export function highlightSql(layer, sql) {
  const fragment = layer.ownerDocument.createDocumentFragment();
  appendTokens(fragment, Prism.tokenize(sql, Prism.languages.sql));
  if (sql.endsWith("\n")) fragment.append("\u200b");
  layer.replaceChildren(fragment);
}
