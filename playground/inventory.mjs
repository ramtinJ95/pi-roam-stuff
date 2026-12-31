// Exercise: how many items are in the bag?
export function countItems(rows) {
  return rows.length;
}

if (import.meta.main) {
  const bag = [{ name: "key", quantity: 1 }, { name: "apple", quantity: 3 }];
  console.log("Total:", countItems(bag), "(expected 4)");
}
