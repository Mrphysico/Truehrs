export const teams = [
  "Design",
  "Engineering",
  "Marketing",
  "Human Resources",
  "Sales",
  "Finance",
  "Operations",
  "Product",
];
const jobs = [
  "Product Designer",
  "Software Engineer",
  "Marketing Manager",
  "HR Specialist",
  "Sales Executive",
  "Financial Analyst",
  "Operations Lead",
  "Product Manager",
];
const names = [
  "Olivia Bennett",
  "James Wilson",
  "Sophia Chen",
  "Ethan Brooks",
  "Mia Johnson",
  "Noah Williams",
  "Isabella Davis",
  "Liam Carter",
  "Amelia Scott",
  "Lucas Reed",
  "Ava Parker",
  "Daniel Miller",
  "Emma Taylor",
  "Ryan Cooper",
  "Grace Lewis",
  "Jack Martin",
  "Chloe Adams",
  "Henry Ford",
  "Nora King",
  "Sam Harris",
  "Ella Green",
  "Owen Wright",
  "Ruby Clark",
  "Alex Morgan",
];
const last = [
  "Stone",
  "Walker",
  "Hill",
  "Graham",
  "Roy",
  "Khan",
  "Jackson",
  "Nguyen",
  "Smith",
  "Shah",
  "Torres",
];
export const statuses = ["Active", "On leave", "Inactive"];
export const types = ["Full-time", "Part-time", "Contract", "Intern"];
export const places = ["New York", "London", "Remote", "San Francisco"];
export const dateKey = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
export function seed() {
  return Array.from({ length: 128 }, (_, i) => {
    const photo = i % 23,
      first = names[photo].split(" ")[0],
      name = i < 23 ? names[i] : first + " " + last[Math.floor(i / 23) - 1];
    const joined = new Date();
    joined.setDate(
      joined.getDate() - (i < 116 ? 2000 - i * 15 : (128 - i) * 2),
    );
    return {
      id: "TH-" + (1001 + i),
      photo: i < 23 ? photo : null,
      name,
      email: name.toLowerCase().replace(" ", ".") + "@acme.example",
      department: teams[i % 8],
      title: jobs[i % 8],
      status: [2, 17, 35, 53, 72, 87, 102, 116].includes(i)
        ? "On leave"
        : [6, 43, 76, 105].includes(i)
          ? "Inactive"
          : "Active",
      type: types[[0, 0, 0, 1, 0, 2, 0, 0, 3][i % 9]],
      location: places[(i * 3 + Math.floor(i / 8)) % 4],
      joined: dateKey(joined),
      manager: i === 0 ? "" : i < 8 ? "TH-1001" : "TH-" + (1001 + (i % 8)),
    };
  });
}
export const columns = {
  name: "Employee",
  id: "Employee ID",
  department: "Department",
  title: "Job title",
  type: "Employment type",
  status: "Status",
  email: "Email",
  location: "Location",
  joined: "Join date",
  manager: "Manager ID",
};
export function download(rows) {
  const cell = (v) =>
    '"' +
    String(v)
      .replace(/^([=+@\-\t\r])/, "'$1")
      .replaceAll('"', '""') +
    '"';
  const csv = [
    Object.values(columns),
    ...rows.map((row) => Object.keys(columns).map((k) => row[k])),
  ]
    .map((line) => line.map(cell).join(","))
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv" }),
  );
  a.download = "employees.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
