const ids = ["apiUrl", "key", "budget"];
chrome.storage.sync.get({ apiUrl: "", key: "", budget: "" }).then(v => {
  for (const id of ids) document.getElementById(id).value = v[id] || "";
});
document.getElementById("save").onclick = async () => {
  const v = {};
  for (const id of ids) v[id] = document.getElementById(id).value.trim();
  v.budget = Number(v.budget) || 0;
  await chrome.storage.sync.set(v);
  document.getElementById("ok").textContent = "Sparat";
  setTimeout(() => (document.getElementById("ok").textContent = ""), 1500);
};
