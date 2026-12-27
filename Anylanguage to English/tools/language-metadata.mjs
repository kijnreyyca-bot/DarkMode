// Language metadata used by tools/build-databases.mjs.
// manualMarkers are common function words used for Latin/shared-script
// language detection. signals are characters that give a small detection
// bonus. Extra unique markers are derived automatically from the dictionaries.

export const LANGUAGE_META = {
  ja: { name: 'Japanese', native: '日本語' },
  ko: { name: 'Korean', native: '한국어' },
  zh: { name: 'Chinese (Simplified/Mandarin)', native: '中文', wiktionary: ['cmn', 'zh'] },
  ru: {
    name: 'Russian', native: 'Русский', signals: 'ыэёъ',
    manualMarkers: 'и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас опять вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между привет спасибо пожалуйста здравствуйте нет доброе утро добрый вечер ночь вода еда дом настройки поиск язык перевод открыть закрыть помощь сегодня завтра вчера друг любовь мир новости время хороший новый меню отправить отмена сохранить удалить'
  },
  uk: {
    name: 'Ukrainian', native: 'Українська', signals: 'іїєґ',
    manualMarkers: 'і й та в у не що він на я з як а то все вона так його але чи ти до же ви за б по тільки її мені було ось від мене ще немає про із йому тепер коли навіть ну раптом якщо вже або ні бути був нього вас знову вам адже там потім себе нічого їй може вони тут де є треба для ми тебе їх ніж була сам щоб без чого теж собі під буде тоді хто цей того тому якого зовсім ним один майже мій тим неї зараз були куди навіщо всіх ніколи можна при нарешті два другий хоч після над більше той через ці нас всього них яка багато хіба три цю моя добре свою цієї перед іноді краще трохи такий їм більш завжди звичайно всю між привіт дякую ласка так ні добрий ранок вечір ніч вода їжа дім налаштування пошук мова переклад відкрити закрити допомога сьогодні завтра вчора друг любов світ новини час новий меню надіслати скасувати зберегти видалити'
  },
  bg: {
    name: 'Bulgarian', native: 'Български', signals: 'ъ',
    manualMarkers: 'и в във не че той на аз с със как а то всички тя така неговият но да ти към у же вие за би по само нейната мен беше ето от мене още сега когато дори е ако вече или нито бъде него вас отново вам там себе нищо може те тук къде има трябва нея ние теб техните отколкото сам без като защо също си под ще тогава кой този защото какъв напълно един почти мой тях бяха никога при накрая два друг поне след над повече през тези нас около всичко тях каква много три тази моя добре своя преди понякога малко такъв им винаги разбира се цялата между здравейте благодаря моля добро утро добър вечер нощ вода храна дом настройки търсене език превод отвори затвори помощ днес утре вчера приятел любов свят новини време нов меню изпрати отказ запази изтрий'
  },
  kk: {
    name: 'Kazakh', native: 'Қазақша', signals: 'әғқңөұүһі',
    manualMarkers: 'және мен бұл ол біз сен сіз олар бар жоқ үшін бен немесе бірақ өйткені қашан қайда неге қалай не кім қандай менің сенің оның біздің сіздің олардың мұнда онда қазір көп аз бәрі әр басқа жақсы жаман жаңа ескі уақыт күн түн сәлем рақмет рахмет өтінемін иә мырза ханым су тамақ үй баптаулар іздеу тіл аудару ашу жабу көмек бүгін ертең кеше дос махаббат әлем жаңалықтар мәзір жіберу болдырмау сақтау жою'
  },
  es: {
    name: 'Spanish', native: 'Español', signals: 'áéíóúüñ',
    manualMarkers: 'el la los las un una unos unas de del que qué y en por para con sin es son está están como cómo más pero muy hay este esta estos estas hola gracias buenos buenas días noches también solo todo todos tiene tienen hacer desde hasta entre sobre otro otra ahora aquí allí cuando cuándo dónde donde señor señora porque quien quién mi mis tu tus su sus nuestro nuestra yo usted ustedes nosotros ellos ellas'
  },
  fr: {
    name: 'French', native: 'Français', signals: 'àâçéèêëîïôùûüÿ',
    manualMarkers: 'le la les un une des du de et est sont que qui quoi dans pour pas plus avec sans sur sous ce cette ces il elle ils elles nous vous je tu mon ma mes ton ta tes son sa ses au aux en se ne comment pourquoi où quand bonjour bonsoir merci oui non très aussi mais tout tous toute toutes être avoir faire aller voir savoir peut peuvent doit doivent chez vers depuis pendant encore déjà toujours jamais rien personne chaque quelque quelques autre autres même alors donc car'
  },
  de: {
    name: 'German', native: 'Deutsch', signals: 'äöüß',
    manualMarkers: 'der die das den dem des ein eine einen einem einer eines und oder aber ist sind war waren sein haben hat hatte werden wird wurde nicht kein keine mit ohne für auf aus bei nach von vor über unter durch gegen zwischen ich du er sie es wir ihr mein meine dein deine seine ihre unser unsere wie was wer wo wann warum weil dass wenn als auch noch schon nur sehr mehr alle alles viele wenige bitte danke hallo guten morgen abend nacht tschüss wiedersehen ja nein herr frau kinder zeit jahr tag'
  },
  pt: {
    name: 'Portuguese', native: 'Português', signals: 'áâãàçéêíóôõúü',
    manualMarkers: 'o a os as de do da dos das que quem qual quais em no na nos nas um uma uns umas por pelo pela para com sem sob sobre entre é são está estão foi foram ser estar ter tem têm como onde quando porque mas mais muito muita pouco olá oi obrigado obrigada bom boa dia tarde noite sim não senhor senhora eu tu ele ela nós vocês eles elas meu minha seu sua nosso nossa isto isso aqui ali agora também tudo todos todas outro outra cada algum alguma nada ninguém sempre nunca então portanto você voce'
  },
  it: {
    name: 'Italian', native: 'Italiano', signals: 'àèéìíîòóùú',
    manualMarkers: 'il lo la i gli le di del della dello dei delle degli che chi cui quale quali in nel nella con per tra fra su sul sulla da dal dalla un uno una è sono sei siamo siete essere avere ho hai ha abbiamo avete hanno come dove quando perché perche ma più piu molto molta poco ciao buongiorno buonasera grazie prego sì si no signore signora io tu lui lei noi voi loro mio mia tuo tua suo sua nostro nostra questo questa questi queste quello quella qui qua lì li ora anche tutto tutti tutte altro altra ogni qualche niente nessuno sempre mai allora dunque però pero perchè'
  },
  nl: {
    name: 'Dutch', native: 'Nederlands', signals: 'éèëï',
    manualMarkers: 'de het een en of maar is zijn was waren worden wordt werd niet geen met zonder voor op uit bij naar van over onder door tussen ik jij je hij zij wij jullie ze mijn jouw zijn haar ons onze hoe wat wie waar wanneer waarom omdat dat die deze dit als ook nog al alleen heel meer veel weinig alsjeblieft alstublieft dank bedankt hallo goedemorgen goedenavond goedenacht hoi doei dag ja nee meneer mevrouw tijd jaar nacht'
  },
  sv: {
    name: 'Swedish', native: 'Svenska', signals: 'åäö',
    manualMarkers: 'och att i en ett är var varit som eller men inte ingen med utan för på av till från om under över mellan det den de denna detta dessa jag du han hon vi ni mig dig honom henne oss er min mitt mina din ditt dina hans hennes vår ert era hur vad vem när varför eftersom också redan bara väldigt mycket mer många få alla allt varje annan annat andra hej tack ja nej herr fru tid år dag natt'
  },
  da: {
    name: 'Danish', native: 'Dansk', signals: 'æøå',
    manualMarkers: 'og at det er var varit som eller men ikke ingen med uden for på af til fra om under over mellem den de dette disse jeg du han hun vi I mig dig ham hende os jer min mit mine din dit dine hans hendes vores jeres deres hvordan hvad hvem hvornår hvorfor fordi også allerede kun meget flere mange få alle alt hver anden andet andre hej tak ja nej hr fru tid år dag nat'
  },
  fi: {
    name: 'Finnish', native: 'Suomi', signals: 'äö',
    manualMarkers: 'ja on ei se että hän ovat mutta kun niin kuin myös vain jo vielä kanssa ilman varten jälkeen ennen aikana yli alla kautta minä sinä me te he minun sinun hänen meidän teidän heidän tämä tuo nämä nuo ne missä mistä mihin milloin miksi miten kuka mikä mitä hei kiitos kyllä herra rouva aika vuosi päivä yö'
  },
  pl: {
    name: 'Polish', native: 'Polski', signals: 'ąćęłńóśźż',
    manualMarkers: 'i w we na z do od po przez dla o ale lub czy że się nie tak jest są był była było być mieć mam masz ma mamy mają to ten ta te tego tej tym jak co kto gdzie kiedy dlaczego bo ponieważ gdy jeśli tylko już jeszcze bardzo więcej wiele mało wszystko wszyscy każdy inny inna ja ty on ona my wy oni one mój moja twój twoja jego jej nasz wasz dziękuję proszę przepraszam dzień dobry dzień rano wieczór noc cześć do widzenia pan pani'
  },
  cs: {
    name: 'Czech', native: 'Čeština', signals: 'áčďéěíňóřšťúůýž',
    manualMarkers: 'a se na je jsou není že ze jsem jsme jste byl byla bylo byli byly být mít mám máš má máme máte mají do od z po při pro pod nad mezi přes bez s ale nebo než protože když kde kdy proč jak co kdo který která které kteří ten ta to tyto ty dobrý den večer noc ahoj děkuji děkuju prosím ano ne velmi velice ještě už jen pouze také taky všechno všichni každý jiný hodně málo paní pan'
  },
  sk: {
    name: 'Slovak', native: 'Slovenčina', signals: 'áäčďéíĺľňóôŕšťúýž',
    manualMarkers: 'a sa na je sú nie že ja ty on ona my vy oni byť mať mám máš má máme máte majú do od z zo po pri pre pod nad medzi cez bez s alebo než pretože keď kde kedy prečo ako čo kto ktorý ktorá ktoré ten tá to tieto ahoj dobrý deň večer noc ďakujem prosím áno veľmi už len tiež všetko všetci každý iný veľa málo pani pán'
  },
  hu: {
    name: 'Hungarian', native: 'Magyar', signals: 'áéíóöőúüű',
    manualMarkers: 'a az és de hogy nem is van vannak volt voltak lesz lesznek egy ez ezek azok én te ő mi ti ők engem téged őt minket titeket őket enyém tiéd övé mienk tietek övék itt ott hol hova honnan mikor miért hogyan ki mi melyik mert ha amikor után előtt alatt fölött mellett között által mint csak már még nagyon kevés sok minden mindenki más szia helló köszönöm kérem igen jó rossz új régi idő nap éjszaka'
  },
  ro: {
    name: 'Romanian', native: 'Română', signals: 'ăâîșț',
    manualMarkers: 'și în este sunt nu cu pe din la un o niște care că dar sau pentru fără sub peste între prin după înainte eu tu el ea noi voi ei ele meu mea tău ta său sa nostru noastră acest această aceste acel aceea unde când de ce cum ce cine bun rea zi noapte bună mult puțin toate toți fiecare alt altă acum aici acolo foarte deja doar încă'
  },
  hr: {
    name: 'Croatian', native: 'Hrvatski', signals: 'čćđšž',
    manualMarkers: 'i u na je su nisu nije da se sa iz od do po za prije poslije ispod iznad između kroz bez ali ili nego jer kada gdje kako zašto što ko tko koji koja koje ovaj ova ovo on ona ono oni one ja ti mi vi moj moja tvoj tvoja njegov njezin naš vaš bok zdravo hvala molim dobar dobra dan noć vrlo još već samo također sve svi svaki drugi druga mnogo malo gospodin gospođa'
  },
  sl: {
    name: 'Slovenian', native: 'Slovenščina', signals: 'čšž',
    manualMarkers: 'in je so ni se za na od do po pri pred med čez brez ampak ali ker ko kje kam kako zakaj kaj kdo ki ka ta to oni one mi vi jaz ti on ona moj moja tvoj tvoja njegov njen naš vaš živjo zdravo hvala prosim da ne dober dobra dan noč zelo že samo tudi vse vsi vsak drug druga veliko malo gospod gospa'
  },
  lt: {
    name: 'Lithuanian', native: 'Lietuvių', signals: 'ąčęėįšųūž',
    manualMarkers: 'ir yra buvo būti ne kad kaip su be nuo iki per pas prie už po tarp bet arba nes kai kur kodėl kas kas aš tu jis ji mes jūs jie jos mano tavo jo jos mūsų jūsų jų šis ši šie tas ta tie čia ten dabar labai daug mažai visi viskas kiekvienas kitas geras blogas naujas senas laikas diena naktis labas ačiū prašau taip ne ponas ponia'
  },
  lv: {
    name: 'Latvian', native: 'Latviešu', signals: 'āčēģīķļņšūž',
    manualMarkers: 'un ir bija būt ne ka ar bez no līdz caur pie pie pēc starp bet vai jo kad kur kāpēc kas es tu viņš viņa mēs jūs viņi viņas mans tavs viņa mūsu jūsu viņu šis šī šie tas tā tie šeit tur tagad ļoti daudz maz visi viss katrs cits labs slikts jauns vecs laiks diena nakts sveiki paldies lūdzu jā nē kungs kundze'
  },
  et: {
    name: 'Estonian', native: 'Eesti', signals: 'äöõü',
    manualMarkers: 'ja on oli olema ei et kui nagu koos ilma jaoks pärast enne ajal üle all kaudu mina sina tema meie teie nemad minu sinu tema meie teie nende see too need need siin seal nüüd väga palju vähe kõik iga teine hea halb uus vana aeg päev öö tere aitäh palun jah ei härra proua'
  },
  is: {
    name: 'Icelandic', native: 'Íslenska', signals: 'áéíóúýþæöð',
    manualMarkers: 'og að er var voru vera hefur hafa ekki með án fyrir á af til frá um undir yfir milli það þessi þessir þessar hann hún þeir þær þau ég þú við þið minn mitt mín þinn þín hans hennar okkar ykkar þeirra hvernig hvað hver hvar hvenær hvers vegna af hverju því líka þegar allir allt annar önnur annað mikið meira margir fáir hæ halló takk já nei herra frú fröken tími ár dagur nótt'
  },
  ga: {
    name: 'Irish', native: 'Gaeilge', signals: 'áéíóú',
    manualMarkers: 'an na ar is agus nó ach go le do ó ag faigh chun mar leis chomh maith olc nua sean inniu amárach inné dia duit le do thoil raibh maith agat sea ní hea conas cad cé cá cathain fáth anois anseo ansin mo do ár bhur seo sin siúd tá sé sí siad táimid tá tú táim'
  },
  cy: {
    name: 'Welsh', native: 'Cymraeg', signals: 'âêîôûŵŷ',
    manualMarkers: 'y yr a ac mae oes oedd roedd yn ar am at gan heb dros drwy rhwng ond neu oherwydd os bod ef hi ni chi nhw fi ti fe my dy ein eich eu hwn hwnnw yma yna ble pryd pam sut beth helo bore da diolch os gwelwch yn dda ie na gwr gwraig amser dydd nos'
  },
  eu: {
    name: 'Basque', native: 'Euskara',
    manualMarkers: 'eta edo ez da du da zen izan zen bat bi hiru zenbat bai ez kaixo eskerrik asko mesedez barkatu egun on arratsalde on gau on jauna andrea ondo gaizki berri zahar denbora egun gau etxea jana ura laguna maite mundua albisteak non noiz zergatik nola zer nor ni zu hura gu zuek haiek nire zure bere gure zuen haien'
  },
  gl: {
    name: 'Galician', native: 'Galego', signals: 'áéíóúñ',
    manualMarkers: 'o a os as un unha uns unhas de do da dos das que quen e en por para con sen é son está están como máis pero moi hai este esta estes estas ola grazas bo boa día noite señor señora tamén só todo todos ten teñen facer desde ata entre sobre outro outra agora aquí alí cando onde porque meu miña teu túa seu súa nós vostede eles elas'
  },
  ca: {
    name: 'Catalan', native: 'Català', signals: 'àçèéíïòóúü·',
    manualMarkers: 'el la els les un una uns unes de del que què i en per amb sense és són està estan com més però molt hi ha aquest aquesta aquests aquestes hola gràcies bon dia vespre nit senyor senyora també només tot tots tens tenir fer anar veure saber pot poden des fins entre sobre altre altra ara aquí allà quan on perquè qui mi meva teu teva seu seva nosaltres vostè ells elles'
  },
  eo: {
    name: 'Esperanto', native: 'Esperanto', signals: 'ĉĝĥĵŝŭ',
    manualMarkers: 'la de kaj en estas estis estos ke kio kiu kie kiam kiel kiom mi vi li ŝi ĝi ni ili min vin lin ŝin ĝin nin ilia jes ne sed aŭ ankaŭ tre pli plej multaj kelkaj ĉiuj ĉiu alia ĉi tio tie saluton dankon bonvenon bonan matenon vesperon nokton sinjoro sinjorino tempo tago nokto'
  },
  sq: {
    name: 'Albanian', native: 'Shqip', signals: 'çë',
    manualMarkers: 'dhe e në me pa nga tek për jo por ose sepse kur ku si pse çfarë kush cili ky ai ajo ne ju ata unë ti im yt ynë juaj tyre kjo ky ai ajo këtu atje tani shumë më pak të gjithë çdo tjetër mirë keq ri e re vjetër kohë ditë natë përshëndetje faleminderit ju lutem po jo zoti zonja'
  },
  af: {
    name: 'Afrikaans', native: 'Afrikaans', signals: 'éèêëïôû',
    manualMarkers: 'die en van is was nie met sonder op uit by na oor onder tussen ek jy hy sy ons julle my jou hoe wat wie waar wanneer waarom omdat dat ook nog net alle alles baie meer elke ander meneer tannie dankie asseblief ja nee goeie môre dag aand'
  },
  sw: {
    name: 'Swahili', native: 'Kiswahili',
    manualMarkers: 'na ya wa kwa katika ni si kuwa kama lakini au pia tu bado sana za hiyo hii huyo yule mimi wewe yeye sisi ninyi wao wangu wako wake wetu wenu nini nani wapi lini kwa nini vipi habari asante tafadhali samahani ndiyo hapana jambo karibu mzuri mbaya mpya zamani siku usiku mwaka wakati'
  },
  id: {
    name: 'Indonesian', native: 'Bahasa Indonesia',
    manualMarkers: 'yang dan di ke dari ini itu atau tetapi tapi tidak bukan adalah ialah ada akan sudah telah belum sedang untuk bagi dengan tanpa dalam pada oleh karena sebab jika kalau ketika saat setelah sebelum sampai hingga seperti sebagai juga lagi pula hanya saja sangat lebih paling banyak semua setiap beberapa lain lainnya saya aku kamu anda dia kami kita kalian mereka apa siapa mana bagaimana mengapa kenapa kapan halo selamat pagi siang sore malam terima kasih maaf ya permisi tolong bantu datang kabar'
  },
  ms: {
    name: 'Malay', native: 'Bahasa Melayu',
    manualMarkers: 'yang dan di ke dari ini itu atau tetapi tapi tidak bukan ialah ada akan sudah telah belum sedang untuk bagi dengan tanpa dalam pada oleh kerana jika kalau apabila ketika selepas sebelum sehingga seperti sebagai juga lagi pula hanya sahaja sangat lebih paling banyak semua setiap beberapa lain lainnya saya aku kamu anda dia kami kita kalian mereka apa siapa mana bagaimana mengapa kenapa bila halo selamat pagi petang malam terima kasih maaf ya permisi tolong bantu datang khabar'
  },
  tl: {
    name: 'Tagalog', native: 'Tagalog',
    manualMarkers: 'ang ng sa mga ay at o pero hindi wala may mayroon ito iyan iyon ako ikaw siya kami tayo kayo sila ko mo niya namin natin ninyo nila ano sino saan kailangan bakit paano kailan po opo hindi salamat magandang umaga hapon gabi mabuti mali bago luma oras araw ginoo binibini'
  },
  vi: {
    name: 'Vietnamese', native: 'Tiếng Việt', signals: 'ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ',
    manualMarkers: 'và là của có không được cho với này khi người những đã đang sẽ một các tôi bạn chúng họ trong trên dưới ra vào thì mà nên rất lắm ạ nhé ơi xin chào cảm ơn gì đâu thế nào làm sao tại vì nhưng hoặc để đến từ ở đi rồi vâng dạ ông bà anh chị em'
  },
  tr: {
    name: 'Turkish', native: 'Türkçe', signals: 'çğıöşü',
    manualMarkers: 've veya ile ama fakat ancak çünkü için gibi kadar sonra önce şimdi burada orada nasıl neden niçin ne zaman nerede kim bu şu bunlar şunlar onlar ben sen biz siz benim senin onun bizim sizin onların bir iki üç çok az daha en her hiç tüm bütün bazı diğer değil var yok olur oldu olan olmak merhaba selam günaydın iyi akşamlar geceler teşekkür ederim teşekkürler lütfen evet hayır özür dilerim hoşça kalın görüşürüz adam kadın'
  },
  az: {
    name: 'Azerbaijani', native: 'Azərbaycanca', signals: 'əğıöşü',
    manualMarkers: 'və bu o biz siz onlar ben sən onun bizim sizin onların bir iki üç çox az daha ən hər heç bütün bəzi digər deyil var yox olur oldu olan olmaq üçün ilə ya amma lakin çünki ancaq sonra əvvəl indi burada orada necə niyə nə zaman harada kim salam günaydın axşam gecə təşəkkür sağol lütfən bəli xeyr bağışlayın sağ salamat'
  },
  ar: {
    name: 'Arabic', native: 'العربية', direction: 'rtl', signals: 'ةى',
    manualMarkers: 'في من على أن هذا هذه هؤلاء ذلك تلك التي الذي الذين ما لا لم لن إن كان كانت يكون هو هي هم هن أنا نحن أنت أنتم أو لكن بل حتى إذا عندما حيث كيف ماذا لماذا متى أين من هل نعم كلا مرحبا أهلا شكرا شكراً عفوا صباح مساء ليلة سيد سيدة ماء طعام بيت إعدادات بحث لغة ترجمة فتح إغلاق مساعدة اليوم غدا غداً أمس صديق حب عالم أخبار وقت جيد جديد قديم قائمة إرسال إلغاء حفظ حذف'
  },
  fa: {
    name: 'Persian', native: 'فارسی', direction: 'rtl', signals: 'پچژگکی',
    manualMarkers: 'و در به از که این آن را با برای بدون تا زیر روی بین اما یا چون وقتی کجا چرا چگونه چه من تو او ما شما آنها اینجا آنجا الان خیلی بیشتر کم همه هر دیگر خوب بد جدید قدیمی زمان روز شب سلام خداحافظ ممنون مرسی لطفا بله نه آقا خانم آب غذا خانه تنظیمات جستجو زبان ترجمه باز بستن کمک امروز فردا دیروز دوست عشق جهان اخبار منو ارسال لغو ذخیره حذف'
  },
  ur: {
    name: 'Urdu', native: 'اردو', direction: 'rtl', signals: 'ٹڈڑںھے',
    manualMarkers: 'اور میں سے کے کی کا کہ یہ وہ ہے ہیں تھا تھی تھے نہیں ہو کر کیا کریں آپ تم ہم مجھے اس ان اسکا اسکی انکا انکی یہاں وہاں اب بہت زیادہ کم سب ہر دوسرے اچھا برا نیا پرانا وقت دن رات سلام خدا حافظ شکریہ مہربانی براہ کرم ہاں جناب صاحبہ پانی کھانا گھر ترتیبات تلاش زبان ترجمہ کھولیں بند مدد آج کل دوست محبت دنیا خبریں مینو بھیجیں منسوخ محفوظ حذف'
  },
  he: { name: 'Hebrew', native: 'עברית', direction: 'rtl' },
  hi: {
    name: 'Hindi', native: 'हिन्दी',
    manualMarkers: 'और में से के की का कि यह वह है हैं था थी थे नहीं हो कर क्या करें आप तुम हम मैं मुझे इस उन उसका उसकी उनका उनकी यहाँ वहाँ अब बहुत अधिक कम सब हर दूसरे अच्छा बुरा नया पुराना समय दिन रात नमस्ते धन्यवाद कृपया हाँ श्रीमान श्रीमती पानी खाना घर सेटिंग्स खोज भाषा अनुवाद खोलें बंद मदद आज कल दोस्त प्यार दुनिया समाचार मेनू भेजें रद्द सहेजें हटाएं'
  },
  mr: {
    name: 'Marathi', native: 'मराठी', signals: 'ळ',
    manualMarkers: 'आणि मध्ये पासून च्या ची चा की हे तो ती आहे आहेत होता होती होते नाही हो कर काय करा तुम्ही मी मला या त्या त्याचा त्यांचा येथे तिथे आता खूप जास्त कमी सर्व प्रत्येक दुसरे चांगले वाईट नवीन जुने वेळ दिवस रात्र नमस्कार धन्यवाद कृपया होय पाणी अन्न घर सेटिंग्ज शोध भाषा भाषांतर उघडा बंद मदत आज उद्या मित्र प्रेम जग बातम्या मेनू पाठवा रद्द जतन हटवा'
  },
  ne: {
    name: 'Nepali', native: 'नेपाली', signals: 'ँ',
    manualMarkers: 'र मा बाट को की का कि यो त्यो हो हुन् थियो थिई थिए छैन गर्न के गर्नुहोस् तपाईं म मलाई यस त्यस यहाँ त्यहाँ अब धेरै बढी कम सबै हरेक अर्को राम्रो नराम्रो नयाँ पुरानो समय दिन राति नमस्ते धन्यवाद कृपया होइन पानी खाना घर सेटिङ खोज भाषा अनुवाद खोल्नुहोस् बन्द मद्दत आज भोलि साथी माया संसार समाचार मेनु पठाउनुहोस् रद्द सुरक्षित मेटाउनुहोस्'
  },
  bn: { name: 'Bengali', native: 'বাংলা' },
  gu: { name: 'Gujarati', native: 'ગુજરાતી' },
  ta: { name: 'Tamil', native: 'தமிழ்' },
  te: { name: 'Telugu', native: 'తెలుగు' },
  kn: { name: 'Kannada', native: 'ಕನ್ನಡ' },
  ml: { name: 'Malayalam', native: 'മലയാളം' },
  si: { name: 'Sinhala', native: 'සිංහල' },
  th: { name: 'Thai', native: 'ไทย' },
  lo: { name: 'Lao', native: 'ລາວ' },
  km: { name: 'Khmer', native: 'ខ្មែរ' },
  my: { name: 'Burmese', native: 'မြန်မာ' },
  hy: { name: 'Armenian', native: 'Հայերեն' },
  ka: { name: 'Georgian', native: 'ქართული' },
  el: { name: 'Greek', native: 'Ελληνικά' },
  uz: { name: 'Uzbek', native: 'Oʻzbekcha', signals: 'ʻʼ' }
};

export const ENGLISH_TERMS = [
  'hello', 'goodbye', 'good morning', 'good afternoon', 'good evening', 'good night',
  'thank you', 'please', 'sorry', 'yes', 'no', 'welcome', 'how are you',
  'what is your name', 'my name is', 'nice to meet you', 'where', 'how much', 'help',
  'water', 'food', 'home', 'settings', 'search', 'language', 'translate', 'open', 'close',
  'read', 'loading', 'error', 'today', 'tomorrow', 'yesterday', 'friend', 'love', 'world',
  'news', 'time', 'good', 'bad', 'new', 'old', 'more', 'menu', 'send', 'cancel', 'save',
  'delete', 'download', 'video', 'music', 'photo', 'comment', 'share', 'follow', 'login',
  'logout', 'next', 'previous', 'weather', 'account', 'profile', 'subscribe', 'article',
  'day', 'night', 'excuse me', 'see you later', 'breakfast', 'lunch', 'dinner', 'coffee',
  'tea', 'beer', 'money', 'price', 'train', 'station', 'airport', 'hotel', 'hospital',
  'doctor', 'police', 'street', 'city', 'country', 'book', 'computer', 'phone', 'internet',
  'email', 'password', 'name', 'address', 'question', 'answer', 'problem', 'family',
  'child', 'man', 'woman', 'who', 'what', 'when', 'where', 'why', 'how'
];

// Fully supported scripts that map directly to one language.
export const UNIQUE_SCRIPTS = ['ja', 'ko', 'zh', 'he', 'bn', 'gu', 'ta', 'te', 'kn', 'ml', 'si', 'th', 'lo', 'km', 'my', 'hy', 'ka', 'el'];
