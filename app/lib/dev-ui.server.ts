import { COUNTRIES, getCountryTierInfo } from "~/lib/ppp";
import { getDevCountry } from "~/lib/session";
import { getAllUsers } from "~/services/userService";

export async function loadDevUI(request: Request) {
  if (!import.meta.env.DEV) return null;

  const devCountry = await getDevCountry(request);
  return {
    users: getAllUsers().map(({ id, name, role }) => ({ id, name, role })),
    devCountry,
    countryTierInfo: getCountryTierInfo(devCountry),
    countries: COUNTRIES,
  };
}
