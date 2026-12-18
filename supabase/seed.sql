-- Reference data: operators, places, routes (with paths from CalMac's own route lines),
-- which places each route serves, and how live routes map to the routes CalMac reports.
-- Run after the migrations. Monthly figures come from scripts/calmac_monthly.py.

insert into public.operators (slug, name, mode, website) values
  ('calmac', 'CalMac Ferries', 'ferry', 'https://www.calmac.co.uk')
on conflict (slug) do nothing;

insert into public.places (slug, name, kind, external_code, location) values
  ('arran', 'Arran', 'island', 'ARR', extensions.st_geogfromtext('SRID=4326;POINT(-5.21086 55.58062)')),
  ('barra', 'Barra', 'island', 'BARR', extensions.st_geogfromtext('SRID=4326;POINT(-7.4568 56.98088)')),
  ('bute', 'Bute', 'island', 'BUTE', extensions.st_geogfromtext('SRID=4326;POINT(-5.09357 55.82742)')),
  ('coll-tiree', 'Coll / Tiree', 'island_group', null, extensions.st_geogfromtext('SRID=4326;POINT(-6.75 56.55)')),
  ('colonsay', 'Colonsay', 'island', 'COLO', extensions.st_geogfromtext('SRID=4326;POINT(-6.21177 56.081)')),
  ('cowal', 'Cowal', 'peninsula', 'COWA', extensions.st_geogfromtext('SRID=4326;POINT(-4.93113 55.9531)')),
  ('cumbrae', 'Cumbrae', 'island', 'CUMB', extensions.st_geogfromtext('SRID=4326;POINT(-4.92563 55.76497)')),
  ('gigha', 'Gigha', 'island', 'GIGH', extensions.st_geogfromtext('SRID=4326;POINT(-5.74909 55.68459)')),
  ('harris-and-north-uist', 'Harris and North Uist', 'island_group', null, extensions.st_geogfromtext('SRID=4326;POINT(-7.05 57.75)')),
  ('iona', 'Iona', 'island', 'IONA', extensions.st_geogfromtext('SRID=4326;POINT(-6.4041 56.33473)')),
  ('islay', 'Islay', 'island', 'ISL', extensions.st_geogfromtext('SRID=4326;POINT(-6.17707 55.73625)')),
  ('kerrera', 'Kerrera', 'island', 'KERR', extensions.st_geogfromtext('SRID=4326;POINT(-5.5495 56.39455)')),
  ('kilcreggan', 'Kilcreggan', 'peninsula', 'KILC', extensions.st_geogfromtext('SRID=4326;POINT(-4.81976 55.98481)')),
  ('lewis', 'Lewis', 'island', 'LEWI', extensions.st_geogfromtext('SRID=4326;POINT(-6.54922 58.21196)')),
  ('lismore', 'Lismore', 'island', 'LIS', extensions.st_geogfromtext('SRID=4326;POINT(-5.55352 56.49399)')),
  ('mull', 'Mull', 'island', 'MULL', extensions.st_geogfromtext('SRID=4326;POINT(-5.77167 56.44687)')),
  ('raasay', 'Raasay', 'island', 'RAAS', extensions.st_geogfromtext('SRID=4326;POINT(-6.04808 57.39696)')),
  ('skye', 'Skye', 'island', 'SKYE', extensions.st_geogfromtext('SRID=4326;POINT(-6.24275 57.31115)')),
  ('small-isles', 'Small Isles', 'island_group', null, extensions.st_geogfromtext('SRID=4326;POINT(-6.29442 56.98141)')),
  ('south-uist', 'South Uist', 'island', 'SUIS', extensions.st_geogfromtext('SRID=4326;POINT(-7.33121 57.26421)'))
on conflict (slug) do nothing;

insert into public.routes (operator_id, slug, name, external_code, is_freight, path)
select o.id, v.slug, v.name, v.code, v.freight, case when v.path is null then null else extensions.st_geogfromtext('SRID=4326;' || v.path) end
from (values
  ('calmac', 'ardmhor-barra-eriskay', 'Ardmhor (Barra) - Eriskay', '080', false, 'LINESTRING(-7.40328 57.00865,-7.39945 57.00982,-7.39691 57.02306,-7.39365 57.02823,-7.31616 57.07149,-7.31053 57.07248,-7.30817 57.07096)'),
  ('calmac', 'ardrossan-brodick', 'Ardrossan - Brodick', '003', false, 'LINESTRING(-5.13714 55.57662,-4.82238 55.64074)'),
  ('calmac', 'berneray-leverburgh', 'Berneray - Leverburgh', '065', false, 'LINESTRING(-7.18013 57.7023,-7.17944 57.70074,-7.14233 57.69689,-7.12499 57.69152,-7.08532 57.69071,-7.0771 57.69187,-7.06957 57.70041,-7.05507 57.71066,-7.04014 57.70989,-7.0347 57.71198,-7.03482 57.71916,-7.02596 57.72794,-7.0279 57.73254,-7.02279 57.73844,-7.0279 57.75172,-7.03826 57.76166,-7.0362 57.76459,-7.02526 57.76651)'),
  ('calmac', 'claonaig-lochranza', 'Claonaig - Lochranza', '004', false, 'LINESTRING(-5.40304 55.86655,-5.3797 55.87069,-5.36493 55.86722,-5.33043 55.84853,-5.30794 55.83349,-5.28751 55.81083,-5.2791 55.77986,-5.27893 55.75504,-5.28185 55.73813,-5.28614 55.72962,-5.30186 55.70773,-5.3008 55.7095,-5.30486 55.71486,-5.32242 55.72668,-5.35193 55.73813,-5.38269 55.7462,-5.38764 55.74928,-5.38778 55.75106)'),
  ('calmac', 'colintraive-rhubodach', 'Colintraive - Rhubodach', '006', false, 'LINESTRING(-5.15274 55.92336,-5.15881 55.92068)'),
  ('calmac', 'fionnphort-iona', 'Fionnphort - Iona', '056', false, 'LINESTRING(-6.37037 56.32602,-6.39099 56.33044)'),
  ('calmac', 'fishnish-lochaline', 'Fishnish - Lochaline', '036', false, 'LINESTRING(-5.80977 56.51446,-5.8101 56.51679,-5.80778 56.51847,-5.77543 56.53015,-5.77368 56.53638,-5.77544 56.53653)'),
  ('calmac', 'gallanach-kerrera', 'Gallanach-Kerrera', '043', false, 'LINESTRING(-5.51034 56.39699,-5.5175 56.39989)'),
  ('calmac', 'gourock-dunoon', 'Gourock - Dunoon', '001', false, 'LINESTRING(-4.81438 55.96068,-4.81615 55.96508,-4.81851 55.9663,-4.83602 55.96636,-4.85391 55.96266,-4.89608 55.94985,-4.92241 55.94567)'),
  ('calmac', 'gourock-kilcreggan', 'Gourock - Kilcreggan', '011', false, 'LINESTRING(-4.81438 55.96068,-4.8203 55.98477)'),
  ('calmac', 'kennacraig-islay', 'Kennacraig - Islay', '030', false, 'LINESTRING(-6.18942 55.62769,-6.20045 55.62371,-6.20332 55.62111,-6.20504 55.61762,-6.20135 55.61047,-6.19036 55.60438,-6.17556 55.59878,-6.15387 55.59327,-6.1391 55.59322,-6.12863 55.59523,-6.05704 55.61235,-5.99811 55.64021,-5.93031 55.66454,-5.86753 55.68958,-5.81426 55.72368,-5.79647 55.72768,-5.76936 55.7383,-5.74776 55.74182,-5.66916 55.74858,-5.61529 55.74769,-5.59817 55.74986,-5.59044 55.75321,-5.57255 55.77059,-5.53094 55.7843,-5.49933 55.80303,-5.48339 55.80674,-5.49102 55.80637,-5.49848 55.80398,-5.53681 55.7827,-5.5763 55.77025,-5.58809 55.75634,-5.59614 55.75299,-5.98812 55.76544,-6.01833 55.77046,-6.06586 55.78598,-6.07733 55.79158,-6.08038 55.79519,-6.09052 55.81836,-6.09673 55.84862,-6.10071 55.85049,-6.10517 55.84811)'),
  ('calmac', 'kennacraig-islay-csay-oban', 'Kennacraig - Islay/C''say/Oban', null, false, null),
  ('calmac', 'largs-cumbrae-slip', 'Largs - Cumbrae Slip', '005', false, 'LINESTRING(-4.87103 55.79488,-4.87636 55.79463,-4.88916 55.78838,-4.8982 55.78665)'),
  ('calmac', 'mallaig-armadale', 'Mallaig - Armadale', '033', false, 'LINESTRING(-5.82797 57.00679,-5.82424 57.00762,-5.82322 57.0141,-5.82509 57.01789,-5.88322 57.0634,-5.88906 57.06569,-5.89476 57.06451)'),
  ('calmac', 'mallaig-eigg-muck-rum-canna', 'Mallaig - Eigg/Muck/Rum/Canna', '051', false, 'LINESTRING(-6.22679 56.83366,-6.22404 56.83254,-6.22543 56.83067,-6.22092 56.82766,-6.21469 56.82629,-6.20209 56.82675,-6.18986 56.82999,-6.12054 56.86471,-6.11767 56.87131,-6.12266 56.87962,-6.1268 56.87979,-6.04382 56.90292,-5.99531 56.9224,-5.97887 56.93172,-5.9157 56.9777,-5.88444 56.99484,-5.86655 57.00285,-5.83676 57.01256,-5.82587 57.01221,-5.82484 57.00774,-5.828 57.00677,-5.82484 57.00759,-5.82611 57.0143,-5.83264 57.01544,-5.8868 57.00811,-6.02476 56.9982,-6.08782 57.00175,-6.22923 57.01556,-6.26175 57.01307,-6.26511 57.01085,-6.26188 57.01371,-6.2461 57.01628,-6.24036 57.02087,-6.24314 57.04012,-6.24915 57.04719,-6.2566 57.05139,-6.29865 57.06588,-6.31278 57.0687,-6.34548 57.06984,-6.36461 57.06882,-6.46505 57.0562,-6.48694 57.05448,-6.49083 57.05604)'),
  ('calmac', 'mallaig-lochboisdale', 'Mallaig - Lochboisdale', null, false, null),
  ('calmac', 'mallaig-oban-lochboisdale', 'Mallaig / Oban - Lochboisdale', '038', false, 'LINESTRING(-5.47648 56.41231,-5.47718 56.41112,-5.47752 56.41339,-5.4844 56.41661,-5.48688 56.42323,-5.49221 56.42643,-5.61284 56.45106,-5.67823 56.48391,-5.71723 56.50114,-5.77208 56.51607,-5.8869 56.53729,-5.92789 56.54885,-5.94029 56.55554,-5.97588 56.57942,-6.02932 56.62489,-6.05564 56.64261,-6.11454 56.66008,-6.21986 56.68227,-6.26484 56.69396,-7.19432 57.12796,-7.20008 57.13361,-7.20933 57.13861,-7.23381 57.14444,-7.27657 57.14734,-7.30419 57.15226,-7.28248 57.14811,-7.25063 57.14611,-7.21476 57.14034,-7.13768 57.14146,-6.99692 57.15077,-6.80672 57.15449,-6.62682 57.15412,-6.50185 57.14183,-6.37276 57.11425,-6.26015 57.08441,-6.19492 57.05231,-6.17088 57.0355,-6.1496 57.02541,-6.10419 57.01219,-5.86473 57.01317,-5.83048 57.01537,-5.8261 57.0142,-5.82473 57.01195,-5.8243 57.00779,-5.82627 57.00728)'),
  ('calmac', 'oban-castlebay', 'Oban - Castlebay', '032', false, 'LINESTRING(-5.47604 56.41197,-5.47729 56.41118,-5.47752 56.41339,-5.4844 56.41661,-5.48688 56.42323,-5.49221 56.42643,-5.61284 56.45106,-5.67823 56.48391,-5.71723 56.50114,-5.77208 56.51607,-5.8869 56.53729,-5.92789 56.54885,-5.94029 56.55554,-5.97588 56.57942,-6.02932 56.62489,-6.04801 56.63819,-6.0615 56.64483,-6.11454 56.66008,-6.16293 56.66622,-6.27985 56.69449,-6.3934 56.73574,-6.42146 56.74455,-6.6334 56.78554,-7.43033 56.93379,-7.47958 56.93699,-7.48726 56.93906,-7.49116 56.9426,-7.49162 56.94853,-7.48854 56.95424,-7.48863 56.95231)'),
  ('calmac', 'oban-castlebay-lochboisdale', 'Oban - Castlebay/Lochboisdale', null, false, null),
  ('calmac', 'oban-coll-tiree', 'Oban - Coll/Tiree', '052', false, 'LINESTRING(-5.47648 56.41231,-5.47718 56.41112,-5.47711 56.41345,-5.48288 56.41671,-5.48659 56.42445,-5.49369 56.42808,-5.6104 56.45264,-5.63446 56.46355,-5.69126 56.4931,-5.72318 56.50633,-5.78004 56.52091,-5.88615 56.54109,-5.91727 56.54961,-5.93357 56.55711,-5.96115 56.57419,-6.0246 56.62784,-6.04718 56.64423,-6.0588 56.64917,-6.09879 56.66084,-6.12129 56.66594,-6.1363 56.66734,-6.14832 56.66752,-6.21969 56.66067,-6.30798 56.64952,-6.39327 56.6347,-6.48558 56.61435,-6.51002 56.61279,-6.52381 56.61514,-6.5156 56.61039,-6.51219 56.60547,-6.51369 56.59875,-6.52041 56.59209,-6.65809 56.52788,-6.69809 56.51535,-6.73717 56.50777,-6.77251 56.50621,-6.79443 56.51042,-6.79896 56.51029,-6.79957 56.50801)'),
  ('calmac', 'oban-colonsay', 'Oban - Colonsay', null, false, null),
  ('calmac', 'oban-colonsay-port-askaig-kennacraig', 'Oban - Colonsay - Port Askaig - Kennacraig', '053', false, 'LINESTRING(-5.47728 56.41159,-5.47747 56.41394,-5.48514 56.41406,-5.50672 56.40376,-5.51723 56.3969,-5.53668 56.37541,-5.54589 56.36836,-5.56772 56.36148,-5.61171 56.35411,-5.66528 56.33683,-5.70564 56.31564,-5.79156 56.27675,-5.88275 56.23959,-5.94023 56.21432,-6.15462 56.0792,-6.17539 56.07018,-6.18817 56.06864,-6.1792 56.06801,-6.17353 56.0648,-6.14795 56.04074,-6.13764 56.02902,-6.09524 55.96722,-6.09182 55.95746,-6.09215 55.93066,-6.10749 55.89228,-6.10577 55.86882,-6.10037 55.85354,-6.10606 55.8474,-6.10741 55.84775,-6.10646 55.84891,-6.11603 55.84655,-6.11436 55.84982,-6.11575 55.84594,-6.10646 55.84891,-6.1073 55.84763,-6.10496 55.84816,-6.10195 55.85034,-6.09728 55.84948,-6.09052 55.81836,-6.08038 55.79519,-6.0743 55.7895,-6.06586 55.78598,-6.01833 55.77046,-5.98812 55.76544,-5.60021 55.75266,-5.59358 55.75345,-5.58809 55.75634,-5.5763 55.77025,-5.53681 55.7827,-5.49848 55.80398,-5.49102 55.80637,-5.48339 55.80674)'),
  ('calmac', 'oban-craignure', 'Oban - Craignure', '031', false, 'LINESTRING(-5.47648 56.41231,-5.47718 56.41112,-5.47781 56.4132,-5.48589 56.41632,-5.48786 56.42314,-5.49328 56.42629,-5.5456 56.43323,-5.60672 56.44643,-5.62445 56.4519,-5.65002 56.46511,-5.67513 56.47203,-5.69062 56.47346,-5.70649 56.47067)'),
  ('calmac', 'oban-lismore', 'Oban - Lismore', '055', false, 'LINESTRING(-5.47648 56.41231,-5.48317 56.41832,-5.49343 56.44349,-5.49458 56.45774,-5.49355 56.47448,-5.49005 56.48895,-5.48197 56.50767,-5.48499 56.51197,-5.49258 56.51151)'),
  ('calmac', 'sconser-raasay', 'Sconser - Raasay', '061', false, 'LINESTRING(-6.11001 57.31385,-6.1117 57.31325,-6.11008 57.31603,-6.09827 57.31684,-6.08608 57.32638,-6.08461 57.34944,-6.08243 57.35102)'),
  ('calmac', 'tarbert-lf-portavadie', 'Tarbert LF - Portavadie', '007', false, 'LINESTRING(-5.40373 55.8661,-5.36013 55.87449,-5.3202 55.8774,-5.31596 55.87637)'),
  ('calmac', 'tayinloan-gigha', 'Tayinloan - Gigha', '060', false, 'LINESTRING(-5.66908 55.65753,-5.73313 55.67789)'),
  ('calmac', 'tobermory-kilchoan', 'Tobermory - Kilchoan', '054', false, 'LINESTRING(-6.0634 56.6234,-6.05801 56.62458,-6.05281 56.62854,-6.05169 56.63201,-6.05268 56.63766,-6.05743 56.64767,-6.09172 56.68832,-6.09396 56.68879)'),
  ('calmac', 'troon-brodick', 'Troon - Brodick', '301', false, 'LINESTRING(-5.13714 55.57662,-4.6685 55.54536)'),
  ('calmac', 'uig-lochmaddy', 'Uig - Lochmaddy', '022', false, 'LINESTRING(-6.37685 57.5863,-6.37179 57.58553,-6.37136 57.58108,-6.37434 57.5795,-6.38651 57.57856,-6.40939 57.57989,-6.53405 57.62306,-6.57364 57.63281,-6.60435 57.63766,-6.6685 57.63934,-6.79612 57.63322,-6.87597 57.62611,-7.06 57.60563,-7.11631 57.60232,-7.12168 57.60116,-7.13137 57.59515,-7.1387 57.59397,-7.14803 57.59414,-7.15706 57.59668)'),
  ('calmac', 'uig-tarbert', 'Uig - Tarbert', '034', false, 'LINESTRING(-6.37685 57.5863,-6.37186 57.58561,-6.37172 57.58128,-6.3834 57.57909,-6.40601 57.58012,-6.41814 57.58427,-6.44041 57.61162,-6.49887 57.66616,-6.70935 57.84376,-6.72333 57.85221,-6.75576 57.86789,-6.76054 57.87202,-6.76416 57.88338,-6.76626 57.88575,-6.77556 57.88992,-6.80489 57.89813,-6.79842 57.89762)'),
  ('calmac', 'uig-tarbert-lochmaddy', 'Uig - Tarbert/Lochmaddy', null, false, null),
  ('calmac', 'ullapool-stornoway', 'Ullapool - Stornoway', '035', false, 'LINESTRING(-5.16066 57.89525,-5.15701 57.89211,-5.15681 57.88966,-5.1652 57.88936,-5.18255 57.89615,-5.21455 57.91354,-5.23505 57.92198,-5.30692 57.94185,-5.34022 57.94815,-5.36824 57.94954,-5.50872 57.94421,-5.53841 57.94526,-5.77436 58.05278,-5.85459 58.08293,-5.89351 58.09578,-5.95449 58.11337,-5.99818 58.12297,-6.02237 58.1266,-6.18191 58.13325,-6.2131 58.1372,-6.30716 58.15912,-6.32263 58.16478,-6.3518 58.17834,-6.36413 58.19385,-6.38682 58.20037,-6.389 58.20359,-6.38675 58.20695)'),
  ('calmac', 'wemyss-bay-rothesay', 'Wemyss Bay - Rothesay', '002', false, 'LINESTRING(-4.88867 55.87606,-4.90833 55.8738,-4.93306 55.86317,-4.95375 55.85708,-4.98174 55.85212,-5.03653 55.84803,-5.05063 55.84253,-5.0541 55.83884,-5.05287 55.83868)')
) as v(operator, slug, name, code, freight, path)
join public.operators o on o.slug = v.operator
on conflict (slug) do nothing;

insert into public.route_places (route_id, place_id)
select r.id, p.id from (values
  ('ardmhor-barra-eriskay', 'barra'),
  ('ardmhor-barra-eriskay', 'south-uist'),
  ('ardrossan-brodick', 'arran'),
  ('berneray-leverburgh', 'harris-and-north-uist'),
  ('claonaig-lochranza', 'arran'),
  ('colintraive-rhubodach', 'bute'),
  ('colintraive-rhubodach', 'cowal'),
  ('fionnphort-iona', 'iona'),
  ('fionnphort-iona', 'mull'),
  ('fishnish-lochaline', 'mull'),
  ('gallanach-kerrera', 'kerrera'),
  ('gourock-dunoon', 'cowal'),
  ('gourock-kilcreggan', 'kilcreggan'),
  ('kennacraig-islay', 'islay'),
  ('kennacraig-islay-csay-oban', 'colonsay'),
  ('kennacraig-islay-csay-oban', 'islay'),
  ('largs-cumbrae-slip', 'cumbrae'),
  ('mallaig-armadale', 'skye'),
  ('mallaig-eigg-muck-rum-canna', 'small-isles'),
  ('mallaig-lochboisdale', 'south-uist'),
  ('mallaig-oban-lochboisdale', 'south-uist'),
  ('oban-castlebay', 'barra'),
  ('oban-castlebay-lochboisdale', 'barra'),
  ('oban-castlebay-lochboisdale', 'south-uist'),
  ('oban-coll-tiree', 'coll-tiree'),
  ('oban-colonsay', 'colonsay'),
  ('oban-colonsay-port-askaig-kennacraig', 'colonsay'),
  ('oban-colonsay-port-askaig-kennacraig', 'islay'),
  ('oban-craignure', 'mull'),
  ('oban-lismore', 'lismore'),
  ('sconser-raasay', 'raasay'),
  ('tarbert-lf-portavadie', 'cowal'),
  ('tayinloan-gigha', 'gigha'),
  ('tobermory-kilchoan', 'mull'),
  ('troon-brodick', 'arran'),
  ('uig-lochmaddy', 'harris-and-north-uist'),
  ('uig-tarbert', 'harris-and-north-uist'),
  ('uig-tarbert-lochmaddy', 'harris-and-north-uist'),
  ('ullapool-stornoway', 'lewis'),
  ('wemyss-bay-rothesay', 'bute'),
  ('wemyss-bay-rothesay', 'cowal')
) as v(route, place)
join public.routes r on r.slug = v.route
join public.places p on p.slug = v.place
on conflict do nothing;

insert into public.route_reporting_links (live_route_id, performance_route_id)
select a.id, b.id from (values
  ('ardmhor-barra-eriskay', 'ardmhor-barra-eriskay'),
  ('ardrossan-brodick', 'ardrossan-brodick'),
  ('berneray-leverburgh', 'berneray-leverburgh'),
  ('claonaig-lochranza', 'claonaig-lochranza'),
  ('colintraive-rhubodach', 'colintraive-rhubodach'),
  ('fionnphort-iona', 'fionnphort-iona'),
  ('fishnish-lochaline', 'fishnish-lochaline'),
  ('gourock-dunoon', 'gourock-dunoon'),
  ('kennacraig-islay', 'kennacraig-islay'),
  ('largs-cumbrae-slip', 'largs-cumbrae-slip'),
  ('mallaig-oban-lochboisdale', 'mallaig-lochboisdale'),
  ('mallaig-oban-lochboisdale', 'oban-castlebay-lochboisdale'),
  ('oban-castlebay', 'oban-castlebay-lochboisdale'),
  ('oban-coll-tiree', 'oban-coll-tiree'),
  ('oban-colonsay-port-askaig-kennacraig', 'kennacraig-islay-csay-oban'),
  ('oban-colonsay-port-askaig-kennacraig', 'oban-colonsay'),
  ('oban-craignure', 'oban-craignure'),
  ('tarbert-lf-portavadie', 'tarbert-lf-portavadie'),
  ('tobermory-kilchoan', 'tobermory-kilchoan'),
  ('troon-brodick', 'ardrossan-brodick'),
  ('uig-lochmaddy', 'uig-tarbert-lochmaddy'),
  ('uig-tarbert', 'uig-tarbert-lochmaddy'),
  ('ullapool-stornoway', 'ullapool-stornoway'),
  ('wemyss-bay-rothesay', 'wemyss-bay-rothesay')
) as v(live, perf)
join public.routes a on a.slug = v.live
join public.routes b on b.slug = v.perf
on conflict do nothing;

-- Winter Tarbert - Lochranza sailings are reported separately; they show under the live
-- Claonaig - Lochranza route. Small routes are reported under their own live route.
insert into public.routes (operator_id, slug, name)
select o.id, 'tarbert-lf-lochranza', 'Tarbert LF - Lochranza' from public.operators o where o.slug = 'calmac'
on conflict (slug) do nothing;

insert into public.route_places (route_id, place_id)
select r.id, p.id from public.routes r, public.places p where r.slug = 'tarbert-lf-lochranza' and p.slug = 'arran'
on conflict do nothing;

insert into public.route_reporting_links (live_route_id, performance_route_id)
select a.id, b.id from (values
  ('gourock-kilcreggan', 'gourock-kilcreggan'),
  ('mallaig-armadale', 'mallaig-armadale'),
  ('gallanach-kerrera', 'gallanach-kerrera'),
  ('mallaig-eigg-muck-rum-canna', 'mallaig-eigg-muck-rum-canna'),
  ('oban-lismore', 'oban-lismore'),
  ('tayinloan-gigha', 'tayinloan-gigha'),
  ('sconser-raasay', 'sconser-raasay'),
  ('claonaig-lochranza', 'tarbert-lf-lochranza')
) as v(live, perf)
join public.routes a on a.slug = v.live
join public.routes b on b.slug = v.perf
on conflict do nothing;
