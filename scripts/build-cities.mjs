// Builds src/data/cities.json from GeoNames (CC BY 4.0) plus a hand-curated list of
// travel hubs, regions and landmarks that are not cities in GeoNames.
// Usage: node scripts/build-cities.mjs   (downloads ~14 MB into .cache/geonames once)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(root, '.cache', 'geonames');
mkdirSync(cache, { recursive: true });

const BASE = 'https://download.geonames.org/export/dump/';
function fetchFile(name) {
  const target = join(cache, name);
  if (!existsSync(target)) {
    console.log('downloading', name);
    execFileSync('curl', ['-sSL', '--fail', '-o', target, BASE + name]);
  }
  if (name.endsWith('.zip')) {
    const txt = target.replace(/\.zip$/, '.txt');
    if (!existsSync(txt)) execFileSync('unzip', ['-o', '-q', target, '-d', cache]);
    return txt;
  }
  return target;
}

const WORLD_TOP = 800;
const INDIA_MIN_POP = 100_000;

// Extra world cities pulled from cities15000 by exact name (country code keeps it unambiguous).
const WORLD_NAMED = `
IS:Reykjavik GR:Fira GR:Mykonos HR:Dubrovnik HR:Split IT:Venice IT:Florence IT:Amalfi IT:Pisa IT:Verona IT:Bologna
IT:Naples IT:Palermo CH:Interlaken CH:Zermatt CH:Luzern=Lucerne CH:Geneva CH:Basel CH:Bern FR:Chamonix-Mont-Blanc=Chamonix FR:Nice FR:Lyon FR:Bordeaux
FR:Marseille FR:Strasbourg FR:Toulouse PT:Porto ES:Sevilla=Seville ES:Granada ES:Ibiza ES:Palma ES:Valencia ES:Bilbao ES:Malaga
GB:Edinburgh GB:Glasgow GB:Manchester GB:Liverpool GB:Oxford GB:Cambridge GB:Bath GB:Belfast GB:Cardiff IE:Galway IE:Cork
BE:Brugge=Bruges BE:Antwerp BE:Gent=Ghent NL:Rotterdam NL:Utrecht NL:The Hague DE:Munich DE:Koeln=Cologne DE:Frankfurt am Main DE:Dresden
DE:Heidelberg DE:Stuttgart DE:Nuremberg NO:Bergen NO:Tromso FI:Rovaniemi AT:Salzburg AT:Innsbruck PL:Krakow
PL:Gdansk SI:Bled ME:Kotor TR:Antalya TR:Izmir TR:Bodrum TR:Goreme MA:Marrakesh MA:Fes MA:Chefchaouen EG:Luxor EG:Aswan
EG:Sharm el-Sheikh ZA:Cape Town TZ:Zanzibar TZ:Arusha LK:Kandy LK:Galle LK:Ella Town=Ella NP:Pokhara BT:Paro BT:Punakha
CN:Lhasa TH:Chiang Mai TH:Phuket TH:Krabi TH:Pai TH:Pattaya TH:Chiang Rai VN:Ha Long VN:Hoi An VN:Da Nang VN:Hue VN:Sa Pa
VN:Nha Trang KH:Siem Reap LA:Luang Prabang ID:Ubud ID:Yogyakarta ID:Denpasar MY:George Town MY:Malacca MY:Kota Kinabalu
PH:Cebu City PH:El Nido JP:Kyoto JP:Nara-shi=Nara JP:Hiroshima JP:Sapporo JP:Fukuoka JP:Nagasaki JP:Kanazawa JP:Naha KR:Jeju City
AU:Cairns AU:Perth AU:Brisbane AU:Adelaide US:San Francisco US:Washington US:Atlanta US:Dallas US:Houston US:Philadelphia US:Phoenix US:Minneapolis US:Detroit CA:Vancouver CA:Calgary NZ:Auckland CH:Zurich IT:Milan IT:Turin DE:Hamburg DE:Dusseldorf ES:Barcelona GB:Birmingham AU:Gold Coast AU:Hobart AU:Darwin AU:Alice Springs AU:Canberra NZ:Queenstown NZ:Rotorua NZ:Christchurch NZ:Wellington
FJ:Nadi PF:Papeete US:Honolulu US:Kahului US:Anchorage US:Las Vegas US:Miami US:Key West US:New Orleans US:Nashville
US:Seattle US:Portland US:Denver US:Boston US:Austin US:San Diego US:Orlando US:Salt Lake City US:Savannah US:Charleston
CA:Banff CA:Whistler CA:Niagara Falls CA:Quebec CA:Victoria CA:Halifax MX:Cancun MX:Tulum MX:Playa del Carmen MX:Oaxaca
MX:San Miguel de Allende CU:Havana DO:Punta Cana CO:Cartagena EC:Puerto Ayora PE:Cusco BO:Uyuni BR:Foz do Iguacu BR:Florianopolis
AR:El Calafate AR:Ushuaia AR:Mendoza AR:San Carlos de Bariloche CL:Valparaiso CL:San Pedro de Atacama CL:Punta Arenas
OM:Salalah IL:Tel Aviv GE:Batumi UZ:Samarkand UZ:Bukhara RU:Kazan RU:Sochi RU:Vladivostok JO:Wadi Musa=Petra JO:Aqaba
`.trim().split(/\s+(?=[A-Z]{2}:)/).map((s) => s.trim());

// Indian travel towns pulled from cities500 by exact name.
const INDIA_NAMED = `
Manali@Himachal Pradesh|Shimla|Dharamsala|Dalhousie|Kulu=Kullu|Mandi|Keylong|Rishikesh|Haridwar|Dehradun|Mussoorie|Naini Tal=Nainital|Almora|Ranikhet|Joshimath
Uttarkashi|Lansdowne|Leh|Kargil|Srinagar|Gulmarg|Pahalgam|Jammu|Katra|Amritsar|Chandigarh|Jaipur|Udaipur|Jodhpur|Jaisalmer|Pushkar
Ajmer|Bikaner|Abu=Mount Abu|Agra|Mathura|Vrindavan|Varanasi|Lucknow|Ayodhya|Khajuraho Group of Monuments=Khajuraho|Orchha|Gwalior|Bhopal|Indore|Ujjain|Jabalpur
Pachmarhi|Mumbai|Pune|Lonavla|Mahabaleshwar|Nashik|Nagpur|Alibag|Panjim=Panaji|Madgaon=Margao|Calangute|Ahmedabad|Vadodara|Surat|Rajkot|Bhuj
Dwarka|Diu|Daman|Bengaluru|Mysuru|Hosapete=Hospet|Gokarna|Udupi|Mangaluru|Madikeri|Chikmagalur|Hyderabad|Visakhapatnam|Vijayawada|Tirupati
Chennai|Puducherry|Madurai|Rameswaram|Kanniyakumari=Kanyakumari|Kodaikanal|Ooty|Coimbatore|Thanjavur|Tiruchirappalli|Kochi|Munnar|Alappuzha
Thiruvananthapuram|Varkala|Kozhikode|Kalpatta=Kalpetta|Thrissur|Kolkata|Darjiling=Darjeeling|Siliguri|Kalimpong|Gangtok|Guwahati|Shillong|Cherrapunjee=Cherrapunji
Kohima|Dimapur|Imphal|Aizawl|Agartala|Itanagar|Tawang Town=Tawang|Dibrugarh|Bhubaneswar|Puri|Konarka|Cuttack|Patna|Bodh Gaya|Gaya|Ranchi
Jamshedpur|Hazaribagh|Raipur|Port Blair|Kavaratti|Gurugram=Gurgaon|Noida|Faridabad|Ghaziabad|Meerut|Kasol|Kaza|Kalpa|Bir|Auli
Kedarnath|Badrinath|Munsiyari|Kausani|Mukteshwar|Pelling|Lachung|Ziro|Hampi|Kovalam|Mahabalipuram|Somnath|Tabo|Sangla|Sonamarg
Mcleod Ganj|Palampur|Kasauli|Chail|Narkanda|Sarahan|Solan|Bhim Tal=Bhimtal|Chamba|Tehri|Rudraprayag|Pithoragarh
Jorhat|Tezpur|Silchar|Shirdi|Kolhapur|Ratnagiri|Murud|Matheran|Karwar|Shivamogga|Hassan|Belur|Badami|Bijapur
Vellore|Kanchipuram|Yercaud|Coonoor|Guruvayur|Kannur|Kollam|Warangal|Araku|Jagdalpur
`.trim().split(/[|\n]/).map((s) => s.trim()).filter(Boolean);

// Hand-entered places: [name, cc, region, lat, lng, aliases]. Used when GeoNames has no
// same-named city within 60 km; a GeoNames match wins because it is surveyed, not remembered.
const EXTRAS = [
  ['Kasol', 'IN', 'Himachal Pradesh', 32.0100, 77.3152, 'Parvati Valley'],
  ['Tosh', 'IN', 'Himachal Pradesh', 32.0167, 77.4500],
  ['Kheerganga', 'IN', 'Himachal Pradesh', 31.9925, 77.5094],
  ['McLeod Ganj', 'IN', 'Himachal Pradesh', 32.2426, 76.3213, 'Mcleodganj'],
  ['Triund', 'IN', 'Himachal Pradesh', 32.2596, 76.3567],
  ['Bir Billing', 'IN', 'Himachal Pradesh', 32.0456, 76.7245, 'Bir'],
  ['Khajjiar', 'IN', 'Himachal Pradesh', 32.5462, 76.0586],
  ['Jibhi', 'IN', 'Himachal Pradesh', 31.5886, 77.3460],
  ['Tirthan Valley', 'IN', 'Himachal Pradesh', 31.6400, 77.4400, 'Tirthan'],
  ['Kaza', 'IN', 'Himachal Pradesh', 32.2276, 78.0710, 'Spiti|Spiti Valley'],
  ['Tabo', 'IN', 'Himachal Pradesh', 32.0936, 78.3830],
  ['Nako', 'IN', 'Himachal Pradesh', 31.8810, 78.6280],
  ['Kalpa', 'IN', 'Himachal Pradesh', 31.5372, 78.2553],
  ['Reckong Peo', 'IN', 'Himachal Pradesh', 31.5380, 78.2710, 'Kinnaur|Recong Peo'],
  ['Chitkul', 'IN', 'Himachal Pradesh', 31.3518, 78.4370],
  ['Sangla', 'IN', 'Himachal Pradesh', 31.4250, 78.2640],
  ['Dhankar', 'IN', 'Himachal Pradesh', 32.0890, 78.2130],
  ['Kibber', 'IN', 'Himachal Pradesh', 32.3320, 78.0090],
  ['Chandratal', 'IN', 'Himachal Pradesh', 32.4750, 77.6170, 'Chandra Taal'],
  ['Keylong', 'IN', 'Himachal Pradesh', 32.5710, 77.0320, 'Lahaul'],
  ['Jispa', 'IN', 'Himachal Pradesh', 32.6370, 77.1830],
  ['Sarchu', 'IN', 'Himachal Pradesh', 32.9060, 77.5800],
  ['Rohtang Pass', 'IN', 'Himachal Pradesh', 32.3716, 77.2466, 'Rohtang'],
  ['Padum', 'IN', 'Ladakh', 33.4664, 76.8847, 'Zanskar'],
  ['Nubra Valley', 'IN', 'Ladakh', 34.5410, 77.5600, 'Nubra|Diskit'],
  ['Hunder', 'IN', 'Ladakh', 34.5850, 77.4720],
  ['Turtuk', 'IN', 'Ladakh', 34.8470, 76.8270],
  ['Pangong Tso', 'IN', 'Ladakh', 33.9030, 78.4580, 'Pangong|Pangong Lake'],
  ['Tso Moriri', 'IN', 'Ladakh', 32.9670, 78.2640, 'Korzok'],
  ['Khardung La', 'IN', 'Ladakh', 34.2780, 77.6040],
  ['Hanle', 'IN', 'Ladakh', 32.7790, 78.9760],
  ['Lamayuru', 'IN', 'Ladakh', 34.2830, 76.7740],
  ['Gulmarg', 'IN', 'Jammu and Kashmir', 34.0484, 74.3805],
  ['Pahalgam', 'IN', 'Jammu and Kashmir', 34.0161, 75.3150],
  ['Sonamarg', 'IN', 'Jammu and Kashmir', 34.3032, 75.2931],
  ['Auli', 'IN', 'Uttarakhand', 30.5290, 79.5660],
  ['Chopta', 'IN', 'Uttarakhand', 30.4700, 79.2000, 'Tungnath'],
  ['Kedarnath', 'IN', 'Uttarakhand', 30.7352, 79.0669],
  ['Badrinath', 'IN', 'Uttarakhand', 30.7433, 79.4938],
  ['Valley of Flowers', 'IN', 'Uttarakhand', 30.7280, 79.6050],
  ['Hemkund Sahib', 'IN', 'Uttarakhand', 30.6990, 79.6160, 'Hemkund'],
  ['Kedarkantha', 'IN', 'Uttarakhand', 31.0230, 78.1720],
  ['Sankri', 'IN', 'Uttarakhand', 31.0790, 78.1840],
  ['Munsiyari', 'IN', 'Uttarakhand', 30.0670, 80.2380, 'Munsyari'],
  ['Kausani', 'IN', 'Uttarakhand', 29.8440, 79.6030],
  ['Mukteshwar', 'IN', 'Uttarakhand', 29.4720, 79.6470],
  ['Jim Corbett', 'IN', 'Uttarakhand', 29.5300, 78.7747, 'Corbett'],
  ['Kalpeshwar', 'IN', 'Uttarakhand', 30.5770, 79.4230],
  ['Ranthambore', 'IN', 'Rajasthan', 26.0173, 76.5026],
  ['Hampi', 'IN', 'Karnataka', 15.3350, 76.4600],
  ['Coorg', 'IN', 'Karnataka', 12.4244, 75.7382, 'Kodagu'],
  ['Wayanad', 'IN', 'Kerala', 11.6103, 76.0828],
  ['Thekkady', 'IN', 'Kerala', 9.6031, 77.1615, 'Periyar'],
  ['Kovalam', 'IN', 'Kerala', 8.4004, 76.9787],
  ['Auroville', 'IN', 'Tamil Nadu', 12.0052, 79.8069],
  ['Goa', 'IN', 'Goa', 15.2993, 74.1240],
  ['North Goa', 'IN', 'Goa', 15.5440, 73.7550, 'Baga|Anjuna'],
  ['South Goa', 'IN', 'Goa', 15.0100, 74.0230, 'Palolem'],
  ['Ajanta Caves', 'IN', 'Maharashtra', 20.5519, 75.7033, 'Ajanta'],
  ['Ellora Caves', 'IN', 'Maharashtra', 20.0258, 75.1780, 'Ellora'],
  ['Rann of Kutch', 'IN', 'Gujarat', 23.8286, 69.6639, 'Kutch|White Rann|Dhordo'],
  ['Somnath', 'IN', 'Gujarat', 20.8880, 70.4012],
  ['Gir', 'IN', 'Gujarat', 21.1243, 70.8242, 'Sasan Gir'],
  ['Pelling', 'IN', 'Sikkim', 27.3000, 88.2330],
  ['Lachung', 'IN', 'Sikkim', 27.6890, 88.7430],
  ['Gurudongmar Lake', 'IN', 'Sikkim', 28.0258, 88.7097, 'Gurudongmar'],
  ['Nathu La', 'IN', 'Sikkim', 27.3866, 88.8308],
  ['Dawki', 'IN', 'Meghalaya', 25.1880, 92.0190],
  ['Mawlynnong', 'IN', 'Meghalaya', 25.2010, 91.9160],
  ['Kaziranga', 'IN', 'Assam', 26.5775, 93.1711],
  ['Majuli', 'IN', 'Assam', 26.9500, 94.1700],
  ['Ziro', 'IN', 'Arunachal Pradesh', 27.5450, 93.8310],
  ['Havelock Island', 'IN', 'Andaman and Nicobar', 11.9760, 92.9870, 'Havelock|Swaraj Dweep'],
  ['Neil Island', 'IN', 'Andaman and Nicobar', 11.8320, 93.0520, 'Shaheed Dweep'],
  ['Agatti', 'IN', 'Lakshadweep', 10.8500, 72.1900, 'Lakshadweep'],
  ['Araku Valley', 'IN', 'Andhra Pradesh', 18.3273, 82.8756, 'Araku'],

  ['Lukla', 'NP', 'Koshi', 27.6857, 86.7278],
  ['Hallstatt', 'AT', 'Upper Austria', 47.5622, 13.6493],
  ['Everest Base Camp', 'NP', 'Koshi', 28.0026, 86.8528, 'EBC'],
  ['Annapurna Base Camp', 'NP', 'Gandaki', 28.5300, 83.8780, 'ABC'],
  ['Lumbini', 'NP', 'Lumbini', 27.4840, 83.2760],
  ['Chitwan', 'NP', 'Bagmati', 27.5291, 84.3542],
  ['Sigiriya', 'LK', 'Central', 7.9570, 80.7603],
  ['Bali', 'ID', 'Bali', -8.4095, 115.1889],
  ['Komodo', 'ID', 'East Nusa Tenggara', -8.5500, 119.4890],
  ['Langkawi', 'MY', 'Kedah', 6.3500, 99.8000],
  ['Koh Samui', 'TH', 'Surat Thani', 9.5120, 100.0136],
  ['Koh Phi Phi', 'TH', 'Krabi', 7.7407, 98.7784, 'Phi Phi'],
  ['Boracay', 'PH', 'Western Visayas', 11.9674, 121.9248],
  ['Mount Fuji', 'JP', 'Shizuoka', 35.3606, 138.7274, 'Fuji'],
  ['Uluru', 'AU', 'Northern Territory', -25.3444, 131.0369, 'Ayers Rock'],
  ['Bora Bora', 'PF', 'Leeward Islands', -16.5004, -151.7415],
  ['Santorini', 'GR', 'South Aegean', 36.3932, 25.4615],
  ['Cinque Terre', 'IT', 'Liguria', 44.1461, 9.6439],
  ['Cappadocia', 'TR', 'Nevsehir', 38.6431, 34.8289],
  ['Wadi Rum', 'JO', 'Aqaba', 29.5765, 35.4200],
  ['Serengeti', 'TZ', 'Mara', -2.3333, 34.8333],
  ['Kilimanjaro', 'TZ', 'Kilimanjaro', -3.0674, 37.3556],
  ['Victoria Falls', 'ZW', 'Matabeleland North', -17.9243, 25.8572],
  ['Maldives', 'MV', 'Kaafu', 4.1755, 73.5093],
  ['Machu Picchu', 'PE', 'Cusco', -13.1631, -72.5450],
  ['Galapagos', 'EC', 'Galapagos', -0.7433, -90.3126],
  ['Easter Island', 'CL', 'Valparaiso', -27.1127, -109.3497, 'Rapa Nui'],
  ['Torres del Paine', 'CL', 'Magallanes', -50.9423, -73.4068, 'Patagonia'],
  ['Yosemite', 'US', 'California', 37.8651, -119.5383],
  ['Grand Canyon', 'US', 'Arizona', 36.0544, -112.1401],
  ['Yellowstone', 'US', 'Wyoming', 44.4280, -110.5885],
  ['Maui', 'US', 'Hawaii', 20.7984, -156.3319],
];

// Search aliases keyed by "CC:GeoNames name".
const ALIASES = {
  'IN:Mumbai': 'Bombay', 'IN:Bengaluru': 'Bangalore', 'IN:Kolkata': 'Calcutta', 'IN:Chennai': 'Madras',
  'IN:Varanasi': 'Banaras|Benares|Kashi', 'IN:Puducherry': 'Pondicherry|Pondy', 'IN:Gurgaon': 'Gurugram',
  'IN:Thiruvananthapuram': 'Trivandrum', 'IN:Kochi': 'Cochin|Kerala', 'IN:Mysuru': 'Mysore', 'IN:Vadodara': 'Baroda',
  'IN:Shimla': 'Simla|Himachal Pradesh|Himachal', 'IN:Prayagraj': 'Allahabad', 'IN:Kozhikode': 'Calicut',
  'IN:Mangaluru': 'Mangalore', 'IN:Visakhapatnam': 'Vizag', 'IN:Ooty': 'Udhagamandalam|Ootacamund',
  'IN:Alappuzha': 'Alleppey', 'IN:Panaji': 'Panjim', 'IN:Tiruchirappalli': 'Trichy', 'IN:Hubballi': 'Hubli',
  'IN:Belagavi': 'Belgaum', 'IN:Dharamsala': 'Dharamshala', 'IN:Leh': 'Ladakh', 'IN:Kohima': 'Nagaland',
  'IN:Srinagar': 'Kashmir', 'IN:Gangtok': 'Sikkim', 'IN:Shillong': 'Meghalaya', 'IN:Port Blair': 'Andaman|Andamans',
  'IN:Delhi': 'Dilli', 'IN:Dehradun': 'Dehra Dun|Uttarakhand', 'IN:Jaipur': 'Rajasthan|Pink City',
  'IN:Hospet': 'Hosapete', 'IN:Madikeri': 'Mercara', 'IN:Cherrapunji': 'Sohra|Cherrapunjee', 'IN:Lonavla': 'Lonavala',
  'IN:Konarka': 'Konark', 'IN:Mahabalipuram': 'Mamallapuram', 'IN:Kalpetta': 'Wayanad',
  'IN:Alibag': 'Alibaug', 'IN:Itanagar': 'Arunachal Pradesh', 'IN:Imphal': 'Manipur', 'IN:Aizawl': 'Mizoram',
  'IN:Agartala': 'Tripura', 'IN:Guwahati': 'Assam|Gauhati', 'IN:Bhubaneswar': 'Odisha|Orissa', 'IN:Patna': 'Bihar',
  'IN:Ranchi': 'Jharkhand', 'IN:Hyderabad': 'Telangana', 'IN:Ahmedabad': 'Gujarat|Amdavad',
  'US:New York City': 'New York|NYC', 'US:Los Angeles': 'LA', 'US:San Francisco': 'SF', 'US:Washington': 'Washington DC|DC',
  'VN:Ho Chi Minh City': 'Saigon|HCMC', 'CN:Beijing': 'Peking', 'MM:Yangon': 'Rangoon', 'RU:Saint Petersburg': 'St Petersburg|St. Petersburg',
  'ID:Denpasar': 'Bali Airport', 'BR:Rio de Janeiro': 'Rio', 'MX:Mexico City': 'CDMX', 'UA:Kyiv': 'Kiev',
  'GR:Fira': 'Thira|Santorini town', 'TR:Goreme': 'Göreme', 'MA:Marrakesh': 'Marrakech', 'PL:Krakow': 'Kraków|Cracow', 'NO:Tromso': 'Tromsø',
  'DE:Frankfurt am Main': 'Frankfurt', 'DE:Munich': 'München', 'DE:Cologne': 'Köln', 'IT:Florence': 'Firenze', 'IT:Venice': 'Venezia',
  'IT:Rome': 'Roma', 'IT:Milan': 'Milano', 'IT:Naples': 'Napoli', 'CZ:Prague': 'Praha', 'AT:Vienna': 'Wien', 'PT:Lisbon': 'Lisboa',
  'ES:Seville': 'Sevilla', 'ES:Palma': 'Mallorca|Majorca', 'CH:Lucerne': 'Luzern', 'CH:Geneva': 'Genève', 'KR:Jeju City': 'Jeju',
  'PH:Cebu City': 'Cebu', 'MY:George Town': 'Penang', 'CA:Quebec': 'Quebec City', 'BR:Foz do Iguacu': 'Iguazu Falls|Iguazu|Iguaçu',
  'AR:San Carlos de Bariloche': 'Bariloche', 'TZ:Zanzibar': 'Stone Town', 'EC:Puerto Ayora': 'Santa Cruz Galapagos',
  'JP:Naha': 'Okinawa', 'AE:Dubai': 'Dubayy', 'TH:Bangkok': 'Krung Thep', 'CN:Guangzhou': 'Canton', 'IL:Tel Aviv': 'Tel Aviv-Yafo',
  'BT:Thimphu': 'Bhutan', 'NP:Kathmandu': 'Nepal', 'LK:Colombo': 'Sri Lanka', 'SG:Singapore': 'Singapura', 'HK:Hong Kong': 'HK',
  'ZA:Cape Town': 'Kaapstad', 'EG:Cairo': 'Al Qahirah', 'TR:Istanbul': 'Constantinople', 'MV:Male': 'Malé',
};

const stripDiacritics = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const norm = (s) => stripDiacritics(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function parseCities(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    const c = line.split('\t');
    return {
      name: c[1], ascii: c[2], lat: +c[4], lng: +c[5], fclass: c[6], fcode: c[7], cc: c[8], admin1: c[10], pop: +c[14],
    };
  });
}

function km(a, b) {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const big = parseCities(fetchFile('cities15000.zip'));
const small = parseCities(fetchFile('cities500.zip'));
const admin1 = new Map(
  readFileSync(fetchFile('admin1CodesASCII.txt'), 'utf8').split('\n').filter(Boolean).map((l) => {
    const c = l.split('\t');
    return [c[0], c[2] || c[1]];
  }),
);
const countryNames = new Map(
  readFileSync(fetchFile('countryInfo.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
    const c = l.split('\t');
    return [c[0], c[4]];
  }),
);
const COUNTRY_RENAMES = { US: 'United States', GB: 'United Kingdom', RU: 'Russia', KR: 'South Korea', KP: 'North Korea', CZ: 'Czechia', TR: 'Türkiye', VN: 'Vietnam', LA: 'Laos', TZ: 'Tanzania', IR: 'Iran', SY: 'Syria', BO: 'Bolivia', VE: 'Venezuela', MD: 'Moldova', BN: 'Brunei', CD: 'DR Congo', CG: 'Congo', MK: 'North Macedonia', PS: 'Palestine' };
for (const [cc, name] of Object.entries(COUNTRY_RENAMES)) countryNames.set(cc, name);

const picked = new Map();
const keyOf = (c) => `${c.cc}:${norm(c.name)}`;
function add(c, extra = {}) {
  const key = keyOf(c);
  const prev = picked.get(key);
  if (prev && prev.pop >= c.pop) return prev;
  const entry = { ...c, region: admin1.get(`${c.cc}.${c.admin1}`) ?? '', ...extra };
  picked.set(key, entry);
  return entry;
}

const world = big.filter((c) => c.cc !== 'IN').sort((a, b) => b.pop - a.pop);
world.slice(0, WORLD_TOP).forEach((c) => add(c));
big.filter((c) => c.fcode === 'PPLC').forEach((c) => add(c));
big.filter((c) => c.cc === 'IN' && c.pop >= INDIA_MIN_POP).forEach((c) => add(c));

const warnings = [];
function findByName(list, cc, name) {
  const n = norm(name);
  return list
    .filter((c) => c.cc === cc && (norm(c.name) === n || norm(c.ascii) === n))
    .sort((a, b) => b.pop - a.pop)[0];
}

for (const item of WORLD_NAMED) {
  const cc = item.slice(0, 2);
  const [lookup, display = lookup] = item.slice(3).split('=');
  const hit = findByName(big, cc, lookup) ?? findByName(small, cc, lookup);
  if (hit) add({ ...hit, name: display });
  else warnings.push(`world city not found: ${item}`);
}
const indiaSmall = small.filter((c) => c.cc === 'IN');
for (const item of INDIA_NAMED) {
  const [spec, display] = item.split('=');
  const [lookup, state] = spec.split('@');
  const name = display ?? lookup;
  const pool = state ? indiaSmall.filter((c) => admin1.get(`IN.${c.admin1}`) === state) : indiaSmall;
  const hit = findByName(pool, 'IN', lookup);
  if (hit) add({ ...hit, name });
  else if (!EXTRAS.some((e) => e[1] === 'IN' && (norm(e[0]) === norm(name) || (e[5] ?? '').split('|').some((a) => norm(a) === norm(name))))) {
    warnings.push(`india town not found and no extra: ${name}`);
  }
}

for (const [name, cc, region, lat, lng, aliases] of EXTRAS) {
  const hand = { name, cc, lat, lng, pop: 20_000, region, aliases, hand: true };
  const hit = findByName(small, cc, name);
  if (hit) {
    const d = km(hit, hand);
    if (d <= 60) {
      add({ ...hit, name, pop: Math.max(hit.pop, 20_000) }, { aliases });
      continue;
    }
    warnings.push(`extra ${name}: GeoNames namesake is ${d.toFixed(0)} km away, keeping hand coordinates`);
  }
  const key = `${cc}:${norm(name)}`;
  picked.set(key, hand);
}

for (const [key, aliases] of Object.entries(ALIASES)) {
  const [cc, name] = [key.slice(0, 2), key.slice(3)];
  const entry = picked.get(`${cc}:${norm(name)}`);
  if (!entry) {
    warnings.push(`alias target not in dataset: ${key}`);
    continue;
  }
  entry.aliases = [entry.aliases, aliases].filter(Boolean).join('|');
}

const list = [...picked.values()].sort((a, b) => b.pop - a.pop);
const regions = [];
const regionIndex = new Map();
const countries = {};
const cities = list.map((c) => {
  countries[c.cc] = countryNames.get(c.cc) ?? c.cc;
  let r = -1;
  if (c.region) {
    if (!regionIndex.has(c.region)) {
      regionIndex.set(c.region, regions.length);
      regions.push(c.region);
    }
    r = regionIndex.get(c.region);
  }
  const row = [c.name, c.cc, r, +c.lat.toFixed(4), +c.lng.toFixed(4)];
  if (c.aliases) row.push(c.aliases);
  return row;
});

const out = join(root, 'src', 'data', 'cities.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ countries, regions, cities }));
console.log(`wrote ${cities.length} places, ${Object.keys(countries).length} countries, ${regions.length} regions`);
console.log(`india: ${cities.filter((c) => c[1] === 'IN').length}, hand-entered: ${list.filter((c) => c.hand).length}`);
if (warnings.length) console.log('\nwarnings:\n' + warnings.join('\n'));
