(function ($) {
    "use strict";
    $(function () {
        $('#tab-container').easytabs({ updateHash: false });

        var nav = $('.navigation-area'), toggle = $('.nav-toggle');
        function setMenu(open) {
            nav.toggleClass('open', open);
            toggle.attr('aria-expanded', open);
        }
        toggle.on('click', function () { setMenu(!nav.hasClass('open')); });
        nav.on('click', 'a', function () {
            setMenu(false);
            window.scrollTo(0, 0);
        });

        $(document).on('scroll', function () {
            $('.header-area').toggleClass('navbar-fixed-top', $(document).scrollTop() > 0);
        });

        // отзывы: раскрыть и свернуть
        $(document).on('click', '.review .more', function () {
            var open = $(this).closest('.review').toggleClass('open').hasClass('open');
            $(this).text(open ? 'Свернуть' : 'Читать полностью').attr('aria-expanded', open);
        });
    });
})(jQuery);
