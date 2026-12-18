/** Apply pending migrations + system seed. The app also does this on boot. */
import { databasePath } from "@/lib/env";
import { openDatabase } from "@/db/client";

openDatabase();
console.log(`✔ Database ready at ${databasePath()}`);
