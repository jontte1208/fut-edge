const ids = ["ghToken", "repo", "budget"];
chrome.storage.sync.get({ ghToken: "", repo: "jontte1208/fut-edge", budget: "", autoOpen: true }).then(v => {
  for (const id of ids) document.getElementById(id).value = v[id] || "";
  document.getElementById("autoOpen").checked = v.autoOpen;
});
document.getElementById("save").onclick = async () => {
  const v = {};
  for (const id of ids) v[id] = document.getElementById(id).value.trim();
  v.repo = v.repo || "jontte1208/fut-edge";
  v.budget = Number(v.budget) || 0;
  v.autoOpen = document.getElementById("autoOpen").checked;
  await chrome.storage.sync.set(v);
  document.getElementById("ok").textContent = "Sparat";
  setTimeout(() => (document.getElementById("ok").textContent = ""), 1500);
};
